<script lang="ts">
  // On-page tabbed island control tile.
  import type { ControlConfig } from '../../controls/model';
  import { islandTabOptions } from '../model';
  import IslandSurface from './IslandSurface.svelte';

  let {
    control,
    pageId,
    pageVisible = true,
    pageRendered = false,
    pressFeedbackDisabled = false,
  }: {
    control: ControlConfig;
    pageId?: string;
    pageVisible?: boolean;
    pageRendered?: boolean;
    pressFeedbackDisabled?: boolean;
  } = $props();

  const options = $derived(islandTabOptions(control));
</script>

<IslandSurface
  islandId={control.id}
  title={options.title}
  header={options.header}
  transition={options.transition ?? 'slide'}
  tabs={options.tabs}
  parentVisible={pageVisible}
  pageRenderVisible={pageRendered}
  editorPreview={pressFeedbackDisabled && !pageRendered}
  hostPageId={pageId}
/>
