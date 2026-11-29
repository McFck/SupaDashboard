<script lang="ts">
  import type { Snippet } from 'svelte';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import { Button } from '$lib/components/ui/button';
  import { Hint } from '$lib/components/ui/tooltip';
  import { brandIcons } from '../../controls/brand-icons';
  import type { CatalogEntry } from '../plugin-store';
  import { nativePlugins } from '../lifecycle';
  import Row from '../../../panel/ui/Row.svelte';
  import Section from '../../../panel/ui/Section.svelte';
  import { followLink, formatDate, formatSize } from './about';
  import PermissionsSection from './PermissionsSection.svelte';
  import PluginHeader from './PluginHeader.svelte';

  let { entry, onback, children }: { entry: CatalogEntry; onback: () => void; children: Snippet } =
    $props();

  const source = $derived(new URL(entry.source));
  const githubRepo = $derived(
    source.hostname === 'github.com' ? source.pathname.match(/^\/([^/]+\/[^/]+)/)?.[1] : undefined,
  );
</script>

<div class="mx-auto grid max-w-[740px] gap-8 px-6 py-9">
  <Button
    variant="ghost"
    size="sm"
    class="w-fit"
    onclick={onback}><ArrowLeft />Market</Button
  >
  <div class="grid gap-3">
    <PluginHeader
      title={entry.title}
      icon={entry.icon}
      version={entry.version}
      trust={nativePlugins.get(entry.id)?.trust === 'dev' ? 'dev' : 'verified'}
      description={entry.description}
      guide={entry.guide || undefined}
    >
      {@render children()}
    </PluginHeader>
  </div>
  <PermissionsSection permissions={entry.permissions} />
  <Section title="About">
    <Row label="Version"><span class="text-sm tabular-nums">{entry.version}</span></Row>
    <Row label="Updated"><span class="text-sm">{formatDate(entry.published)}</span></Row>
    <Row label="Size"><span class="text-sm tabular-nums">{formatSize(entry.size)}</span></Row>
    <Row label="Source">
      <Hint
        text={entry.source}
        side="bottom"
      >
        {#snippet children(props)}
          <a
            {...props}
            href={entry.source}
            class="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium text-primary"
            onclick={(event) => followLink(event, entry.source)}
          >
            {#if githubRepo}
              <svg
                class="size-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"><path d={brandIcons['brand-github']} /></svg
              >
            {/if}
            <span class="truncate underline underline-offset-2"
              >{githubRepo ?? entry.source.replace(/^https:\/\//, '')}</span
            >
          </a>
        {/snippet}
      </Hint>
    </Row>
  </Section>
</div>
