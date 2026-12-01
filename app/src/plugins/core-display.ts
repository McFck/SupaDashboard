import type { ActionContext, Param, PluginApi } from '../features/plugins/contracts';
import { ActionFailure } from '../features/automation/action-failure';
import { isAppKey } from '../features/apps/keys';
import { appParam } from '../features/apps/picker.svelte';
import { titleParam, windowParam, windowsParam } from '../features/apps/window-params';
import { currentRuntime } from '../app/runtime/session.svelte';
import { splitForSession } from '../features/display/split-controller';
import { settings } from '../features/settings/state.svelte';

const modeParam: Param = {
  key: 'mode',
  label: 'Mode',
  type: 'select',
  default: 'toggle',
  suggestions: [
    { value: 'toggle', label: 'Toggle' },
    { value: 'enter', label: 'Split' },
    { value: 'exit', label: 'Restore' },
  ],
};

const sideParam: Param = {
  key: 'side',
  label: 'Side',
  type: 'select',
  default: 'right',
  suggestions: [
    { value: 'right', label: 'Right' },
    { value: 'left', label: 'Left' },
    { value: 'top', label: 'Top' },
    { value: 'bottom', label: 'Bottom' },
  ],
  visible: (args) => args.mode !== 'exit',
};

const sizeParam: Param = {
  key: 'size',
  label: 'Size',
  type: 'select',
  default: '50',
  suggestions: [
    { value: '25', label: '25%' },
    { value: '30', label: '30%' },
    { value: '33', label: '33%' },
    { value: '40', label: '40%' },
    { value: '50', label: '50%' },
    { value: '60', label: '60%' },
    { value: '67', label: '67%' },
    { value: '75', label: '75%' },
  ],
  visible: (args) => args.mode !== 'exit',
};

const pageParam: Param = {
  key: 'page',
  label: 'Page',
  type: 'select',
  default: '',
  suggestions: () => [
    { value: '', label: 'Keep current page' },
    ...settings.deck.pages
      .filter((page) => !page.island)
      .map((page) => ({ value: page.id, label: page.name })),
  ],
  visible: (args) => args.mode !== 'exit',
};

const splitAppParam: Param = {
  ...appParam,
  visible: (args) => args.mode !== 'exit',
};

const splitWindowsParam: Param = {
  ...windowsParam,
  visible: (args) => args.mode !== 'exit' && isAppKey(args.app),
};

const splitWindowParam: Param = {
  ...windowParam,
  visible: (args) => args.mode !== 'exit' && isAppKey(args.app) && args.windows === 'window',
};

const splitTitleParam: Param = {
  ...titleParam,
  visible: (args) => args.mode !== 'exit' && isAppKey(args.app) && args.windows === 'title',
};

function splitRuntime(context: ActionContext | undefined) {
  const runtime = currentRuntime();
  if (!context || context.signal.aborted || !runtime?.isOwner) {
    throw new Error('Display split runtime is unavailable');
  }
  return runtime;
}

export function registerCoreDisplay(api: PluginApi) {
  api.registerAction({
    id: 'display.split',
    title: 'Toggle split screen',
    params: [
      modeParam,
      sideParam,
      sizeParam,
      pageParam,
      splitAppParam,
      splitWindowsParam,
      splitWindowParam,
      splitTitleParam,
    ],
    bindableVariable: () => 'display.split',
    run: async (args, context) => {
      const runtime = splitRuntime(context);
      try {
        await splitForSession(runtime).run(args, context?.eventAncestry);
      } catch (error) {
        throw new ActionFailure(
          typeof error === 'string'
            ? error
            : error instanceof Error
              ? error.message
              : 'Could not split dashboard',
        );
      }
    },
  });
  api.registerVariable({
    id: 'display.split',
    name: 'Split screen',
    type: 'boolean',
    initialValue: false,
    persistent: false,
    readOnly: true,
  });
}
