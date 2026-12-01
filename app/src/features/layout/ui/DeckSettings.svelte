<script lang="ts">
  // The inspector with nothing selected: the page's applet, the canvas backdrop and the grid geometry of the page.
  import Workflow from '@lucide/svelte/icons/workflow';
  import SettingsIcon from '@lucide/svelte/icons/settings';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Slider } from '$lib/components/ui/slider';
  import { Switch } from '$lib/components/ui/switch';
  import { Hint } from '$lib/components/ui/tooltip';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import Choice from '../../plugins/ui/Choice.svelte';
  import { applets } from '../../plugins/registry';
  import { appletFor } from '../../applets/deck';
  import ColorField from '$lib/components/ColorField.svelte';
  import { splitAlpha, withAlpha } from '$lib/palette';
  import { settings } from '../../settings/state.svelte';
  import type { Page } from '../../settings/schema';
  import { commit, labelEdit } from '../history.svelte';
  import { ICON_SCALE, LABEL_SCALE } from '../../settings/defaults';
  import { setPageApplet, setPageHidden } from '../page-commands';
  import { finishGridResize } from '../slot-edits';
  import AutoSwitchEditor from './AutoSwitchEditor.svelte';
  import { islandPageLimits } from '../../islands/layout';
  import type { IslandPageSource } from '../../islands/model';
  import Row from '../../../panel/ui/Row.svelte';
  import Section from '../../../panel/ui/Section.svelte';

  type GridKey = 'rows' | 'cols' | 'size' | 'gap';
  type GridSetting = {
    key: GridKey;
    label: string;
    min: number;
    max: number;
    unit?: string;
    locked?: boolean;
  };

  const CANVAS_PALETTE = ['#0a0a0a', '#171717', '#0f172a', '#1e1b4b', '#052e16', '#3f0d12'];

  let {
    page,
    islandSource,
    onopenplugin,
  }: {
    page: Page;
    islandSource?: IslandPageSource;
    onopenplugin: (id: string) => void;
  } = $props();

  const NONE = '';
  const appletOptions = $derived([
    { value: NONE, label: 'None' },
    ...[...applets.values()].map((applet) => ({ value: applet.id, label: applet.title })),
    ...(page.applet && !applets.has(page.applet)
      ? [{ value: page.applet, label: page.applet, unavailable: true }]
      : []),
  ]);
  const applet = $derived(appletFor(page));
  const hasGrid = $derived(applet.slots.some((slot) => slot.grid === 'page'));
  const miniLimits = $derived(
    page.island || islandSource ? islandPageLimits(page.id, settings, islandSource) : null,
  );

  const gridSettings = $derived<GridSetting[]>(
    miniLimits
      ? [
          {
            key: 'rows',
            label: 'Rows',
            min: miniLimits.fixedRows ?? 1,
            max: miniLimits.fixedRows ?? miniLimits.maxRows,
            locked: miniLimits.fixedRows !== undefined,
          },
          {
            key: 'cols',
            label: 'Columns',
            min: miniLimits.fixedCols ?? 1,
            max: miniLimits.fixedCols ?? miniLimits.maxCols,
            locked: miniLimits.fixedCols !== undefined,
          },
          { key: 'gap', label: 'Gap', min: 0, max: 20, unit: 'px' },
        ]
      : [
          { key: 'rows', label: 'Rows', min: 1, max: 8 },
          { key: 'cols', label: 'Columns', min: 1, max: 14 },
          ...(page.sizing === 'manual'
            ? [{ key: 'size' as const, label: 'Cell size', min: 60, max: 240, unit: 'px' }]
            : []),
          { key: 'gap', label: 'Gap', min: 0, max: 40, unit: 'px' },
        ],
  );

  function setCanvasColour(value: string) {
    const { hex, alpha } = splitAlpha(value);
    labelEdit('Canvas colour');
    settings.display.background = { ...settings.display.background, color: hex, opacity: alpha };
  }

  function setCanvasMode(mode: string) {
    if ((mode === 'color' || mode === 'wallpaper') && mode !== settings.display.background.mode) {
      commit('Canvas background');
      settings.display.background = { ...settings.display.background, mode };
    }
  }

  function setCanvasRadius(radius: number) {
    labelEdit('Canvas radius');
    settings.display.background = { ...settings.display.background, radius };
  }

  function setIconScale(scale: number) {
    labelEdit('Icon size');
    settings.display.iconScale = scale;
  }

  function setLabelScale(scale: number) {
    labelEdit('Text size');
    settings.display.labelScale = scale;
  }

  function setSizing(auto: boolean) {
    const sizing = auto ? 'auto' : 'manual';
    if (page.sizing !== sizing) {
      commit('Deck sizing');
      page.sizing = sizing;
    }
  }

  let autoSwitchOpen = $state(false);
  const autoSwitchCount = $derived(page.autoSwitch?.rules.length ?? 0);

  /** Grid size when the current slider gesture started. */
  let gridBefore: { rows: number; cols: number } | undefined;

  function setGrid(key: GridKey, value: number) {
    gridBefore ??= { rows: page.rows, cols: page.cols };
    // Through settings: the `page` prop is not bound, and Svelte warns when a child mutates it.
    const live = settings.deck.pages.find((entry) => entry.id === page.id);
    if (live) {
      live[key] = value;
    }
  }

  // Items outside a shrunk grid are only hidden while the slider is held; releasing it deletes them.
  function commitGrid(key: GridKey) {
    const from = gridBefore ?? { rows: page.rows, cols: page.cols };
    gridBefore = undefined;
    if (key === 'rows' || key === 'cols') {
      finishGridResize(page.id, from);
    }
  }
</script>

<header class="flex h-12 shrink-0 items-center px-4">
  <p class="flex-1 font-semibold">{page.island ? 'Tab layout' : 'Page'}</p>
</header>
<div
  class="grid min-h-0 min-w-0 flex-1 content-start gap-6 overflow-x-hidden overflow-y-auto p-4 [scrollbar-gutter:stable]"
>
  {#if !page.island}
    <Section>
      <Row
        label="Applet"
        for="page-applet"
      >
        <div class="flex w-48 min-w-0 items-center gap-1.5">
          <Choice
            id="page-applet"
            class="min-w-0 flex-1"
            value={page.applet ?? NONE}
            options={appletOptions}
            showPluginMark={false}
            onchange={(value) => setPageApplet(page.id, value || undefined)}
          />
          {#if applet.plugin}
            {@const pluginId = applet.plugin}
            <Hint text="Applet settings">
              {#snippet children(props)}
                <Button
                  {...props}
                  variant="outline"
                  size="icon"
                  aria-label="Applet settings"
                  onclick={() => onopenplugin(pluginId)}
                >
                  <SettingsIcon />
                </Button>
              {/snippet}
            </Hint>
          {/if}
        </div>
      </Row>
      <Row
        label="Hide from swipe"
        for="page-hidden"
      >
        <Switch
          id="page-hidden"
          checked={Boolean(page.hidden)}
          onCheckedChange={(checked) => setPageHidden(page.id, checked)}
        />
      </Row>
      <div class="pt-1">
        <Button
          variant="secondary"
          class="w-full justify-between"
          onclick={() => (autoSwitchOpen = true)}
        >
          <span class="flex items-center gap-2"><Workflow />Auto-switch</span>
          {#if autoSwitchCount > 0}
            <Badge
              variant="outline"
              class="tabular-nums">{autoSwitchCount}</Badge
            >
          {/if}
        </Button>
      </div>
    </Section>
  {/if}
  {#if !page.island}
    <Section title="Canvas">
      <Row label="Background">
        <ToggleGroup.Root
          type="single"
          variant="outline"
          class="w-48"
          aria-label="Background"
          value={settings.display.background.mode}
          onValueChange={setCanvasMode}
        >
          <ToggleGroup.Item
            value="color"
            class="flex-1">Colour</ToggleGroup.Item
          >
          <ToggleGroup.Item
            value="wallpaper"
            class="flex-1">Wallpaper</ToggleGroup.Item
          >
        </ToggleGroup.Root>
      </Row>
      {#if settings.display.background.mode === 'color'}
        <Row
          label="Colour"
          wide
        >
          <ColorField
            palette={CANVAS_PALETTE}
            value={withAlpha(
              settings.display.background.color,
              settings.display.background.opacity,
            )}
            onchange={setCanvasColour}
          />
        </Row>
      {/if}
      <Row label="Corner radius">
        <div class="flex w-40 items-center gap-3">
          <Slider
            type="single"
            class="min-w-0 flex-1"
            value={settings.display.background.radius}
            min={0}
            max={60}
            step={1}
            onValueChange={setCanvasRadius}
          />
          <span class="w-10 text-right text-sm tabular-nums text-muted-foreground">
            {settings.display.background.radius}px
          </span>
        </div>
      </Row>
    </Section>
    <Section title="Actions">
      <Row label="Icon size">
        <div class="flex w-40 items-center gap-3">
          <Slider
            type="single"
            class="min-w-0 flex-1"
            aria-label="Icon size"
            value={settings.display.iconScale}
            min={ICON_SCALE.min}
            max={ICON_SCALE.max}
            step={ICON_SCALE.step}
            onValueChange={setIconScale}
          />
          <span class="w-10 text-right text-sm tabular-nums text-muted-foreground">
            {Math.round(settings.display.iconScale * 100)}%
          </span>
        </div>
      </Row>
      <Row label="Text size">
        <div class="flex w-40 items-center gap-3">
          <Slider
            type="single"
            class="min-w-0 flex-1"
            aria-label="Text size"
            value={settings.display.labelScale}
            min={LABEL_SCALE.min}
            max={LABEL_SCALE.max}
            step={LABEL_SCALE.step}
            onValueChange={setLabelScale}
          />
          <span class="w-10 text-right text-sm tabular-nums text-muted-foreground">
            {Math.round(settings.display.labelScale * 100)}%
          </span>
        </div>
      </Row>
    </Section>
  {/if}
  {#if hasGrid}
    <Section title="Grid">
      {#if !page.island}
        <Row
          label="Auto fit"
          for="auto-fit"
        >
          <Switch
            id="auto-fit"
            checked={page.sizing === 'auto'}
            onCheckedChange={setSizing}
          />
        </Row>
      {/if}
      {#each gridSettings as setting (setting.key)}
        <Row label={setting.label}>
          {#if setting.locked}
            <span class="text-sm tabular-nums text-muted-foreground">
              {page[setting.key]}{setting.unit ?? ''}
            </span>
          {:else}
            <div class="flex w-40 items-center gap-3">
              <Slider
                type="single"
                class="min-w-0 flex-1"
                value={page[setting.key]}
                min={setting.min}
                max={setting.max}
                step={1}
                onValueChange={(value) => setGrid(setting.key, value)}
                onValueCommit={() => commitGrid(setting.key)}
              />
              <span class="w-10 text-right text-sm tabular-nums text-muted-foreground">
                {page[setting.key]}{setting.unit ?? ''}
              </span>
            </div>
          {/if}
        </Row>
      {/each}
    </Section>
  {/if}
</div>
<AutoSwitchEditor
  bind:open={autoSwitchOpen}
  {page}
/>
