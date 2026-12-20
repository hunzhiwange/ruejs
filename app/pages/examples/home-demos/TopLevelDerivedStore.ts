import { ref, signal } from '@rue-js/rue'

export interface ArchetypeOption {
  id: 'anime_female' | 'western_female' | 'cyber_medic'
  label: string
  renderer: string
}

export interface CharacterRecipeState {
  archetype: ArchetypeOption['id']
  visibility: Record<'head' | 'outfit' | 'weapon', boolean>
  meta: {
    badge?: string
  }
}

export const archetypesRef = ref<ArchetypeOption[]>([
  { id: 'anime_female', label: '二次元卡通母版', renderer: 'Unlit Toon' },
  { id: 'western_female', label: '欧美写实真人母版', renderer: '4K Studio PBR' },
  { id: 'cyber_medic', label: '赛博战术医疗母版', renderer: 'PBR + Emissive' },
])

export const studioRecipeRef = ref<CharacterRecipeState>({
  archetype: 'anime_female',
  visibility: {
    head: true,
    outfit: true,
    weapon: true,
  },
  meta: {
    badge: undefined,
  },
})

export const presetTagsRef = ref<string[]>(['骨骼绑定', '表情BlendShape', '模块化换装'])

export const lightingSignal = signal<'三点柔光' | '冷色轮廓光'>('三点柔光')

export const studioStoreBag = {
  recipeRef: studioRecipeRef,
}

export function selectArchetype(id: ArchetypeOption['id']) {
  studioRecipeRef.value = {
    ...studioRecipeRef.value,
    archetype: id,
    meta: {
      badge: id === 'western_female' ? '4K PBR 真人贴图' : undefined,
    },
  }
}

export function togglePartVisibility(part: 'head' | 'outfit' | 'weapon') {
  const prev = studioRecipeRef.value.visibility
  studioRecipeRef.value = {
    ...studioRecipeRef.value,
    visibility: {
      ...prev,
      [part]: !prev[part],
    },
  }
}
