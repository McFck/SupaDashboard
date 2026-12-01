use super::model::{Position, Request, Windows, parse_request};

#[test]
fn quit_cannot_force_termination_or_pretend_to_target_one_window() {
    for extra in [
        serde_json::json!({}),
        serde_json::json!({"force":true}),
        serde_json::json!({"windows":"main"}),
    ] {
        let mut raw = serde_json::json!({"op":"quit", "app":"aumid:Chat"});
        raw.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let result = parse_request(serde_json::from_value(raw).unwrap());
        assert_eq!(result.is_ok(), extra.as_object().unwrap().is_empty());
    }
}

#[test]
fn window_selection_defaults_and_validation_protect_the_native_boundary() {
    let parse = |extra: serde_json::Value| {
        let mut raw = serde_json::json!({ "op": "toggle", "app": "aumid:Steam" });
        raw.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        serde_json::from_value::<Request>(raw)
            .map_err(|e| e.to_string())
            .and_then(parse_request)
    };
    assert_eq!(parse(serde_json::json!({})).unwrap().windows, Windows::All);
    for bad in [
        serde_json::json!({"windows":"recent"}),
        serde_json::json!({"windows":null}),
        serde_json::json!({"windows":"title", "title":" "}),
        serde_json::json!({"windows":"window", "title":""}),
        serde_json::json!({"title":3}),
        serde_json::json!({"title":"bad\nname"}),
        serde_json::json!({"title":"x".repeat(1025)}),
        serde_json::json!({"windows":"main", "hide":"close", "force":true}),
    ] {
        assert!(parse(bad.clone()).is_err(), "{bad}");
    }
    let command = parse(serde_json::json!({"windows":"title", "title":" STEAM "})).unwrap();
    assert_eq!(command.windows, Windows::Title);
    assert_eq!(command.title, "steam");
    let command = parse(serde_json::json!({"windows":"window", "title":"Friends List"})).unwrap();
    assert_eq!(command.windows, Windows::Window);
    assert_eq!(command.title, "friends list");
}

#[test]
fn position_and_split_size_are_validated_at_the_native_boundary() {
    let parse = |raw: serde_json::Value| {
        serde_json::from_value::<Request>(raw)
            .map_err(|e| e.to_string())
            .and_then(parse_request)
    };
    for bad in [
        serde_json::json!({"op":"focus", "app":"aumid:Chrome", "position":"center"}),
        serde_json::json!({"op":"minimize", "app":"aumid:Chrome", "position":"left"}),
        serde_json::json!({"op":"close", "app":"aumid:Chrome", "position":"right"}),
        serde_json::json!({"op":"quit", "app":"aumid:Chrome", "position":"full"}),
        serde_json::json!({"op":"focus", "app":"aumid:Chrome", "splitSize":50}),
        serde_json::json!({"op":"focus", "app":"aumid:Chrome", "position":"full", "splitSize":50}),
        serde_json::json!({"op":"focus", "app":"aumid:Chrome", "position":"left", "splitSize":10}),
        serde_json::json!({"op":"focus", "app":"aumid:Chrome", "position":"left", "splitSize":90}),
    ] {
        assert!(parse(bad.clone()).is_err(), "{bad}");
    }
    let command = parse(
        serde_json::json!({"op":"focus", "app":"aumid:Chrome", "position":"left", "splitSize":65}),
    )
    .unwrap();
    assert_eq!(command.position, Some(Position::Left));
    assert_eq!(command.split_size, Some(65));
}
