import type { ReactElement } from 'react'
import {
  aiModelLabel,
  aiProvider,
  aiProviderRequiresApiKey,
  errorMessage,
  OPENAI_REGIONS,
  openAiRegionLabel,
  type AiProviderConfig,
  type OpenAiRegion,
} from '@reflect/core'
import { Drawer, DrawerContent, DrawerTitle } from '@/mobile/scroll-drawer.tsx'
import { useAsyncAction } from '@/hooks/use-async-action.ts'
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsMenuRow,
  SettingsSelectRow,
  type SettingsMenuOption,
} from '@/mobile/settings-list.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

/** The menu value of an OpenAI entry without a region (the global endpoint). */
const GLOBAL_REGION = 'global'

// One native menu row in the actions group: the sheet does not scroll, so a
// row per region, or a group of its own, pushes the actions off a phone screen.
const REGION_OPTIONS: readonly SettingsMenuOption<OpenAiRegion | typeof GLOBAL_REGION>[] = [
  { value: GLOBAL_REGION, label: openAiRegionLabel(undefined) },
  ...OPENAI_REGIONS.map((region) => ({ value: region, label: openAiRegionLabel(region) })),
]

interface AiProviderActionsDrawerProps {
  /** The provider the sheet manages; null renders nothing (exit animation). */
  provider: AiProviderConfig | null
  /** Whether that provider is the current app default. */
  isDefault: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onMakeDefault: (id: string) => void
  onSetDefaultModel: (id: string, model: string) => void
  /** Change an OpenAI entry's data-residency region (undefined = global). */
  onSetOpenAiRegion: (id: string, region: OpenAiRegion | undefined) => void
  /** Delete the key from the keychain, then drop the settings entry. */
  onRemove: (id: string) => Promise<void>
}

/**
 * The per-provider management sheet (the `ChromeMenuDrawer` pattern):
 * tapping a configured provider row in Settings offers the default model,
 * an OpenAI entry's data-residency region, make-default and remove.
 * Removing deletes the keychain entry first, exactly like desktop —
 * both actions come from `useAiProviders`, this is only the touch shell.
 */
export function AiProviderActionsDrawer({
  provider,
  isDefault,
  open,
  onOpenChange,
  onMakeDefault,
  onSetDefaultModel,
  onSetOpenAiRegion,
  onRemove,
}: AiProviderActionsDrawerProps): ReactElement {
  const { logger } = useCoreServices()
  const { run, pending: removing } = useAsyncAction()
  const providerInfo = provider === null ? null : aiProvider(provider.provider)
  const models =
    provider === null || providerInfo === null
      ? []
      : providerInfo.models.some((model) => model.id === provider.model)
        ? providerInfo.models
        : [
            {
              id: provider.model,
              label: aiModelLabel(provider.provider, provider.model),
            },
            ...providerInfo.models,
          ]
  const title =
    provider === null || providerInfo === null
      ? ''
      : aiProviderRequiresApiKey(provider.provider) || provider.keyHint !== ''
        ? `${providerInfo.label} ·····${provider.keyHint}`
        : `${providerInfo.label} · No API key`

  // A failed removal (keychain write, settings store) keeps the sheet open —
  // closing would read as success — and logs; the row is still there to retry.
  const remove = async (id: string): Promise<void> => {
    await run(async () => {
      try {
        await onRemove(id)
        onOpenChange(false)
      } catch (cause) {
        logger.error('AI provider removal failed:', errorMessage(cause))
      }
    })
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-label="Manage AI provider">
        {provider !== null && providerInfo !== null ? (
          <>
            <DrawerTitle>{title}</DrawerTitle>
            <div className="flex flex-col gap-6 px-4 pb-8 pt-4">
              <SettingsGroup header="Default model">
                {models.map((model) => (
                  <SettingsSelectRow
                    key={model.id}
                    label={model.label}
                    selected={model.id === provider.model}
                    onPress={() => {
                      onSetDefaultModel(provider.id, model.id)
                      onOpenChange(false)
                    }}
                  />
                ))}
              </SettingsGroup>
              <SettingsGroup>
                {provider.provider === 'openai' ? (
                  <SettingsMenuRow
                    label="Data residency"
                    value={provider.region ?? GLOBAL_REGION}
                    options={REGION_OPTIONS}
                    onChange={(region) => {
                      onSetOpenAiRegion(provider.id, region === GLOBAL_REGION ? undefined : region)
                      onOpenChange(false)
                    }}
                  />
                ) : null}
                <SettingsActionRow
                  label={isDefault ? 'Default provider' : 'Use as default'}
                  disabled={isDefault}
                  onPress={() => {
                    onMakeDefault(provider.id)
                    onOpenChange(false)
                  }}
                />
                <SettingsActionRow
                  label="Remove provider"
                  tone="destructive"
                  pending={removing}
                  onPress={() => void remove(provider.id)}
                />
              </SettingsGroup>
            </div>
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  )
}
