//! A loopback bridge shared by a plugin's open pages, with one channel per webview.
mod actions;
mod pairing;
mod server;
mod stream;
mod wire;

use std::sync::{Arc, Weak};

use tauri::{
    Manager, Webview,
    ipc::{Channel, JavaScriptChannelId},
};
use tokio::{
    sync::oneshot,
    task::{AbortHandle, JoinHandle},
    time::timeout,
};

use crate::plugin_host::PluginHost;

use actions::{Action, ScrollFrame};
use server::{Bridge, RequestAction, Snapshot};

#[derive(Default)]
pub(super) struct Listener {
    bridge: Weak<Bridge>,
    task: Option<JoinHandle<()>>,
}

pub(super) struct Watcher {
    id: u32,
    bridge: Arc<Bridge>,
    task: AbortHandle,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.task.abort();
        self.bridge.cancel(self.id);
    }
}

fn grant(host: &PluginHost, plugin: &str) -> Result<String, String> {
    host.installed(plugin)?
        .manifest
        .permissions
        .browser
        .clone()
        .ok_or_else(|| "Plugin has no browser permission".into())
}

#[tauri::command]
pub async fn plugin_browser_watch(
    webview: Webview,
    plugin: String,
    events: Channel<Snapshot>,
) -> Result<u32, String> {
    let host = webview.state::<PluginHost>();
    let changing = host.changing.lock().await;
    grant(&host, &plugin)?;
    let id = host.caps.handle();
    host.caps.with(&plugin, webview.label(), |owned| {
        owned.browser_start = Some(id)
    });
    drop(changing);
    let mut active = host.caps.browser.lock().await;
    let bridge = active.bridge.upgrade();
    if bridge.is_none() {
        if let Some(task) = active.task.as_mut() {
            // The last watcher aborts the server. Await it before rebinding the listener.
            let _ = task.await;
        }
        active.task = None;
    }
    host.caps.with(&plugin, webview.label(), |owned| {
        if owned.browser_start != Some(id) {
            return Err("WebCompanion page closed".into());
        }
        owned.browser_start = None;
        let extension = grant(&host, &plugin)?;
        let bridge = match bridge {
            Some(bridge) if bridge.plugin == plugin && bridge.extension() == extension => bridge,
            Some(_) => return Err("Browser bridge is in use".into()),
            None => {
                let path = host.data(&plugin).join(".browser.json");
                let (bridge, task) = Bridge::start(plugin.clone(), extension, path)?;
                let bridge = Arc::new(bridge);
                *active = Listener {
                    bridge: Arc::downgrade(&bridge),
                    task: Some(task),
                };
                bridge
            }
        };
        let mut snapshots = bridge.snapshots();
        let task = tauri::async_runtime::spawn(async move {
            loop {
                let snapshot = snapshots.borrow_and_update().clone();
                if events.send(snapshot).is_err() || snapshots.changed().await.is_err() {
                    break;
                }
            }
        })
        .inner()
        .abort_handle();
        owned.browser = Some(Watcher { id, bridge, task });
        Ok(id)
    })
}

#[tauri::command]
pub fn plugin_browser_unwatch(webview: Webview, plugin: String, watch: u32) -> Result<(), String> {
    let host = webview.state::<PluginHost>();
    grant(&host, &plugin)?;
    host.caps.with(&plugin, webview.label(), |owned| {
        if owned
            .browser
            .as_ref()
            .is_some_and(|watcher| watcher.id == watch)
        {
            owned.browser = None;
        }
    });
    Ok(())
}

fn watched<T>(
    webview: &Webview,
    plugin: &str,
    watch: u32,
    use_watch: impl FnOnce(&Watcher) -> Result<T, wire::Failure>,
) -> Result<T, String> {
    let host = webview.state::<PluginHost>();
    let extension = grant(&host, plugin)?;
    host.caps.with(plugin, webview.label(), |owned| {
        let watcher = owned
            .browser
            .as_ref()
            .filter(|entry| entry.id == watch && entry.bridge.extension() == extension)
            .ok_or("WebCompanion is unavailable")?;
        use_watch(watcher).map_err(String::from)
    })
}

#[tauri::command]
pub fn plugin_browser_pair(
    webview: Webview,
    plugin: String,
    watch: u32,
) -> Result<pairing::PairCode, String> {
    if webview.label() != "panel" {
        return Err("Pair WebCompanion from the control panel".into());
    }
    watched(&webview, &plugin, watch, |watcher| {
        watcher.bridge.pair(watch)
    })
}

#[tauri::command]
pub fn plugin_browser_unpair(webview: Webview, plugin: String, watch: u32) -> Result<(), String> {
    if webview.label() != "panel" {
        return Err("Unpair WebCompanion from the control panel".into());
    }
    watched(&webview, &plugin, watch, |watcher| watcher.bridge.unpair())
}

#[tauri::command]
pub async fn plugin_browser_action(
    webview: Webview,
    plugin: String,
    watch: u32,
    action: Action,
    completion: Option<JavaScriptChannelId>,
) -> Result<(), String> {
    let completion = completion.map(|id| id.channel_on(webview.clone()));
    let result = async {
        action.validate_input()?;
        match &action {
            Action::SplitWindowMarker { .. } => {
                Err("Split window markers are managed by the dashboard".into())
            }
            Action::SplitTab {
                session,
                cover: Some(bounds),
                ..
            } => {
                if webview.label() != "main" {
                    return Err("The dashboard must place the split window".into());
                }
                let session = session.clone();
                let bounds = bounds.clone();
                send_action(&webview, &plugin, watch, action).await?;
                cover_split_window(&webview, &plugin, watch, session, bounds).await
            }
            _ => send_action(&webview, &plugin, watch, action).await,
        }
    }
    .await;
    if let Some(completion) = completion {
        // The invoke response also carries the result if the channel could not deliver it.
        let _ = completion.send(result.as_ref().err());
    }
    result
}

async fn send_action(
    webview: &Webview,
    plugin: &str,
    watch: u32,
    action: Action,
) -> Result<(), String> {
    let (reply, result) = oneshot::channel();
    watched(webview, plugin, watch, |watcher| {
        watcher.bridge.send(RequestAction { action, reply })
    })?;
    timeout(wire::DEADLINE * 2, result)
        .await
        .map_err(|_| "Browser did not respond")?
        .map_err(|_| "Browser is offline")?
        .map_err(String::from)
}

async fn cover_split_window(
    webview: &Webview,
    plugin: &str,
    watch: u32,
    session: String,
    bounds: wire::DisplayBounds,
) -> Result<(), String> {
    let placement = async {
        send_action(
            webview,
            plugin,
            watch,
            Action::SplitWindowMarker {
                session: session.clone(),
                show: true,
            },
        )
        .await?;
        let session = session.clone();
        tokio::task::spawn_blocking(move || {
            crate::apps::browser_split::cover(
                &session,
                bounds.left,
                bounds.top,
                bounds.width as i32,
                bounds.height as i32,
            )
        })
        .await
        .map_err(|_| "Could not place the split browser window")?
    }
    .await;
    let cleanup = send_action(
        webview,
        plugin,
        watch,
        Action::SplitWindowMarker {
            session,
            show: false,
        },
    )
    .await;
    placement.and(cleanup)
}

#[tauri::command]
pub fn plugin_browser_scroll(
    webview: Webview,
    plugin: String,
    watch: u32,
    frame: ScrollFrame,
) -> Result<(), String> {
    frame.validate()?;
    watched(&webview, &plugin, watch, |watcher| {
        watcher.bridge.scroll(frame)
    })
}
