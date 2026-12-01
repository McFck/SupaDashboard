<script lang="ts">
  // On-page tabbed island control tile.
  import type { ControlConfig } from '../../controls/model';
  import { readIslandOptions } from '../model';
  import IslandSurface from './IslandSurface.svelte';

  let {
    control,
    pageId,
    pageVisible = true,
    pageRendered = false,
    editorPreview = false,
  }: {
    control: ControlConfig;
    pageId?: string;
    pageVisible?: boolean;
    pageRendered?: boolean;
    editorPreview?: boolean;
  } = $props();

  const options = $derived(readIslandOptions(control.options));
</script>

<IslandSurface
  islandId={control.id}
  title={options.title}
  header={options.header}
  transition={options.transition ?? 'slide'}
  tabs={options.tabs}
  parentVisible={pageVisible}
  pageRenderVisible={pageRendered}
  {editorPreview}
  hostPageId={pageId}
/>
