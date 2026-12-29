import type { DeepReadonly, DefineComponent } from 'vue'

/** Asset id → where the file is: a URL to download, or the file itself when the host downloads it. */
export type AssetResolver = (assetId: string) => string | Blob | Promise<string | Blob>
export interface ViewerAssetApi {
  assetsUrl?: string
  fileUrlsUrl?: string
  headers?: Record<string, string>
}
export type TwinBindingTarget =
  | { type: 'asset-instance'; instanceId: string }
  | { type: 'asset-node'; instanceId: string; assetNodeId: string }
  | { type: 'primitive'; nodeId: string }
  /** Any scene node by id, such as a group. */
  | { type: 'node'; nodeId: string }
export interface TwinDevice {
  id: string
  name: string
  type?: string
}
export interface TwinVariableDefinition {
  id: string
  key: string
  name: string
  dataType: 'number' | 'boolean' | 'string'
  unit?: string
}
export interface TwinBinding {
  id: string
  target: TwinBindingTarget
  device: TwinDevice
  variables: TwinVariableDefinition[]
}
export interface TwinRuntimeValue {
  bindingId: string
  variableKey: string
  value: number | boolean | string
  updatedAt: string
}
/** 大屏与 Viewer 共用的选中项，点击空白时为 null。 */
export type ViewerSelection = Readonly<{
  target: Readonly<TwinBindingTarget>
  bindingTarget: Readonly<TwinBindingTarget> | null
  bindingId: string | null
  deviceId: string | null
  deviceName: string | null
}> | null

export type ViewerClickFocus = boolean | ((event: ViewerTargetClick) => boolean)

export interface ViewerLoadedEvent {
  /** 当前场景保存的镜头，按编辑器中的顺序。 */
  bookmarks: ViewerBookmark[]
  projectId: string
  projectName: string
  objectCount: number
  bindingCount: number
  warnings: string[]
}
/** One variable of the object's device. `value` is null until data has arrived. */
export interface ViewerObjectValue {
  key: string
  name: string
  unit?: string
  value: number | boolean | string | null
  updatedAt: string | null
}
/** The data of one scene object. */
export interface ViewerObjectData {
  nodeId: string
  name: string
  kind: SceneNodeV2['kind']
  device: TwinDevice | null
  bindingId: string | null
  values: ViewerObjectValue[]
}
/** target-click: the camera focuses on the clicked object and the host receives its data. */
export interface ViewerTargetClick {
  target: TwinBindingTarget
  bindingTarget?: TwinBindingTarget
  device?: TwinDevice
  bindingId?: string
  data: ViewerObjectData
}
export type TwinSceneViewerEvents = {
  loaded: [info: ViewerLoadedEvent]
  error: [message: string]
  'selection-change': [selection: ViewerSelection]
  'interaction-event': [event: ViewerInteractionEvent]
  'target-click': [event: ViewerTargetClick]
}
export interface EffectParameters {
  color: string
  opacity: number
  speed: number
  padding: number
  text: string
  height?: number
  scale?: number
  variables?: string[]
}
export type EffectKind =
  'box-glow' | 'ground-pulse' | 'outline' | 'child-highlight' | 'fence' | 'radar' | 'ripple' | 'beam'
export interface EffectInstance {
  id: string
  kind: EffectKind
  target: TwinBindingTarget
  parameters: EffectParameters
  sourceTemplateId?: string
}
export type RelativeEffectTarget =
  { mode: 'current-target' } | { mode: 'root-instance' } | { mode: 'asset-node'; assetNodeId: string }
export interface EffectTemplate {
  version: 1
  id: string
  origin: 'builtin' | 'local'
  name: string
  description: string
  category: string
  effects: { id: string; kind: EffectKind; parameters: EffectParameters; target: RelativeEffectTarget }[]
}
export type RuleOperator = '>' | '>=' | '<' | '<=' | '==' | '!='
export type RuleCondition =
  | { dataType: 'number'; operator: RuleOperator; value: number }
  | { dataType: 'boolean'; operator: '==' | '!='; value: boolean }
  | { dataType: 'string'; operator: '==' | '!='; value: string }
export interface VisualRule {
  id: string
  bindingId: string
  target: TwinBindingTarget
  variableKey: string
  condition: RuleCondition
  enabled: boolean
  priority: number
  template: EffectTemplate | null
}
export type AnimationPlayMode = 'toggle' | 'once' | 'loop'
export type InteractionTrigger = 'click' | 'double-click' | 'hover-enter' | 'hover-leave'
export type InteractionMetadataValue =
  string | number | boolean | null | InteractionMetadataValue[] | { [key: string]: InteractionMetadataValue }
export type InteractionMetadata = Record<string, InteractionMetadataValue>
export type SceneInteraction = {
  id: string
  enabled: boolean
  source: TwinBindingTarget
  trigger: InteractionTrigger
  action: { target?: TwinBindingTarget } & (
    | { type: 'select' | 'clear-selection' | 'focus' | 'show' | 'hide' | 'toggle' | 'highlight' }
    | { type: 'emit-event'; eventName: string; metadata?: InteractionMetadata }
    | { type: 'play-animation'; clip: string; mode: AnimationPlayMode }
    | { type: 'stop-animation'; clip?: string }
    | { type: 'fly-to-bookmark'; bookmarkId: string }
  )
}
export interface ViewerInteractionEvent {
  eventName: string
  interactionId: string
  trigger: InteractionTrigger
  sourceTarget: Readonly<TwinBindingTarget>
  triggerTarget: Readonly<TwinBindingTarget>
  actionTarget: Readonly<TwinBindingTarget>
  deviceId: string | null
  metadata: Readonly<InteractionMetadata>
}

export interface ViewerBookmark {
  id: string
  name: string
}
export type ViewerQuality = 'auto' | 'low' | 'medium' | 'high'
export type DataSourceType = 'websocket' | 'http' | 'static'
/** 'unconfigured': the scene has no enabled data source, so no runtime values will ever appear. */
export type DataSourceConnectionStatus = 'unconfigured' | 'connecting' | 'connected' | 'disconnected' | 'error'
/** The live state of one data interface. */
export interface DataSourceRuntimeState {
  id: string
  name: string
  type: DataSourceType
  status: DataSourceConnectionStatus
  error: string | null
  messageCount: number
}
export type ViewerRuntimeState = DeepReadonly<{
  projectId: string | null
  bindings: TwinBinding[]
  runtimeValues: Record<string, TwinRuntimeValue>
  resolutionByBindingId: Record<string, 'resolved' | 'unresolved'>
  bindingRevision: number
  runtimeRevision: number
  resolutionRevision: number
  dataSourceType: DataSourceType
  dataSourceStatus: DataSourceConnectionStatus
  dataSourceMessageCount: number
  dataSourceError: string | null
  /** One entry per data interface; the fields above summarize them. */
  dataSourceStates: DataSourceRuntimeState[]
}> & { getRuntimeValue(bindingId: string, variableKey: string): DeepReadonly<TwinRuntimeValue> | null }
export interface TwinSceneViewerPublicApi {
  selectTarget(target: TwinBindingTarget): boolean
  selectDevice(deviceId: string): boolean
  getSelection(): ViewerSelection
  clearSelection(): void
  /** Moves the camera to an object. */
  playAnimation(nodeId: string, clip: string, mode?: AnimationPlayMode): boolean
  stopAnimation(nodeId: string, clip?: string): boolean
  focusTarget(target: TwinBindingTarget): Promise<boolean>
  /** Moves the camera to the object bound to a device. */
  focusDevice(deviceId: string): Promise<boolean>
  /** The data of one object; null when it does not exist. */
  getObjectData(target: TwinBindingTarget): ViewerObjectData | null
  getRuntimeState(): ViewerRuntimeState | null
  /** Camera views saved in the editor. */
  getBookmarks(): ViewerBookmark[]
  flyToBookmark(bookmarkId: string, durationSeconds?: number): Promise<boolean>
  /** Back to the project's opening view. */
  resetView(durationSeconds?: number): Promise<boolean>
}
/** Newest scene format this SDK can open; scenes from a newer editor are rejected with an upgrade hint. */
export declare const SCENE_DOCUMENT_VERSION: number
/** Checks a scene JSON and returns a clean copy; throws when it cannot be opened. */
export function loadSceneDocument(raw: unknown): { document: SceneDocumentV2; dropped: string[] }
export type Vector3Tuple = [number, number, number]
export interface SceneTransform {
  position: Vector3Tuple
  rotation: Vector3Tuple
  scale: Vector3Tuple
}
export interface SceneSettingsV2 {
  autoRotate?: boolean
  rendering?: {
    campusLight: boolean
    glass: boolean
    foliage: boolean
    flatShadows: boolean
    anisotropy: 1 | 4 | 8
    tone: 'neutral' | 'aces'
    antialias: 'auto' | 'smaa' | 'fxaa'
    mergeStatic: boolean
  }
  helpers: { grid: boolean; axes: boolean }
  ground: { enabled: boolean; size: number; color: string }
  sky: {
    mode: 'physical' | 'gradient' | 'color' | 'hdr'
    color: string
    hdrAssetId: string | null
    environmentIntensity: number
  }
  time: { hour: number; azimuth: number }
  lighting: { ambientIntensity: number; sunIntensity: number; shadows: boolean }
  fog: { enabled: boolean; density: number }
  post: {
    exposure: number
    bloom: { enabled: boolean; intensity: number; threshold: number }
    vignette: boolean
    contrast: number
    saturation: number
  }
}
export interface CameraViewV2 {
  position: Vector3Tuple
  target: Vector3Tuple
  fov?: number
  aspect?: number
}
export interface ModelMaterial {
  color?: string
  texture?: boolean
  opacity?: number
  metalness?: number
  roughness?: number
  emissive?: string
  emissiveIntensity?: number
}

export interface SurfacePattern {
  kind: string
  scale: number
  color: string
}
interface SceneNodeBaseV2 {
  id: string
  parentId: string | null
  name: string
  transform: SceneTransform
  visible: boolean
  locked: boolean
}
export type SceneNodeV2 = SceneNodeBaseV2 &
  (
    | {
        kind: 'model'
        model: {
          assetId: string
          material?: ModelMaterial
          overrides?: Record<string, { material?: ModelMaterial; visible?: boolean }>
          animation?: { clip: string | null; loop: boolean; speed: number }
        }
      }
    | {
        kind: 'primitive'
        primitive: {
          shape: 'box' | 'plane' | 'cylinder' | 'sphere' | 'cone'
          color: string
          width?: number
          height?: number
          depth?: number
          radiusTop?: number
          radiusBottom?: number
          radialSegments?: number
          opacity?: number
          emissive?: number
          metalness?: number
          roughness?: number
          /** Surface pattern (grid, tiles, stripes, lawn, asphalt, water). Since 0.5.0. */
          pattern?: SurfacePattern
        }
      }
    | { kind: 'group' }
    | {
        kind: 'path'
        path: {
          points: Vector3Tuple[]
          closed: boolean
          style: 'flow' | 'tube' | 'line'
          color: string
          width: number
          speed: number
          opacity: number
        }
      }
    | {
        kind: 'area'
        area: {
          points: Vector3Tuple[]
          color: string
          opacity: number
          wallHeight: number
          label: string
          /** Since 0.5.0. */
          pattern?: SurfacePattern
        }
      }
    | {
        kind: 'label'
        label: {
          text: string
          style: 'tag' | 'title' | 'pin'
          color: string
          background: string
          size: number
          leader: boolean
        }
      }
    | {
        kind: 'light'
        light: {
          type: 'point' | 'spot'
          color: string
          intensity: number
          distance: number
          angle: number
          castShadow: boolean
        }
      }
    /** The parent of info panels; its template applies to all of them. */
    | { kind: 'panel-group'; template: PanelTemplate }
    /** An info panel placed in the scene, a child of a panel-group. */
    | { kind: 'panel'; panel: PanelInstance }
  )
export interface CameraBookmark {
  id: string
  name: string
  view: CameraViewV2
  thumbnail?: string
}
/** What a group's panels show. Changing it changes every panel in the group. */
export interface PanelTemplate {
  /** Empty: the device's name, or the node's. */
  title: string
  /** Width in metres: panels shrink with distance like any object and always face the camera. */
  width: number
  /** 'always' stays visible; 'click' appears when the linked object is clicked. */
  trigger: 'always' | 'click'
  fields: Array<{
    id: string
    label: string
    variableKey: string
    unit?: string
    dataType?: 'number' | 'boolean' | 'string'
  }>
}
/** What differs from the template on one panel. */
export interface PanelInstance {
  /** The linked object: the panel shows its device's data. */
  targetNodeId?: string
  title?: string
  hiddenFields?: string[]
}
export interface SceneDocumentV2 {
  version: 2
  projectId: string
  metadata: { name?: string; updatedAt: string }
  dataSources?: ProjectDataSource[]
  settings: SceneSettingsV2
  cameraView?: CameraViewV2
  nodes: SceneNodeV2[]
  bindings: TwinBinding[]
  effects?: EffectInstance[]
  visualRules?: VisualRule[]
  interactions?: SceneInteraction[]
  bookmarks: CameraBookmark[]
}
export const TwinSceneViewer: DefineComponent<
  {
    /** The scene JSON: a parsed object, or a URL that returns it. */
    scene: object | string
    /** The scene only holds asset ids; this says where each file is. */
    resolveAsset?: AssetResolver
    assetApi?: ViewerAssetApi
    focusOnClick?: ViewerClickFocus
    onSelectionChange?: (selection: ViewerSelection) => void
    onInteractionEvent?: (event: ViewerInteractionEvent) => void
    onTargetClick?: (event: ViewerTargetClick) => void
    onLoaded?: (info: ViewerLoadedEvent) => void
    onError?: (message: string) => void
    /** Overrides the scene idle rotation setting when provided. */
    autoRotate?: boolean
    /** Defaults to auto. Set low, medium or high to use a fixed quality tier. */
    quality?: ViewerQuality
    /** Show the scene's info panels. Default true; hosts with their own UI can turn it off. */
    panels?: boolean
    /** Auth headers for HTTP data sources: tokens never live in the scene, the host provides them. */
    dataRequestHeaders?: (
      source: Extract<ProjectDataSource, { type: 'http' }>,
    ) => Record<string, string> | Promise<Record<string, string> | undefined> | undefined
  },
  TwinSceneViewerPublicApi
>
export type ProjectDataSource = {
  id: string
  name: string
  enabled: boolean
  /** The devices this interface provides; omitted = every device found in its data. */
  devices?: Array<{ deviceId: string; variables?: string[] }>
} & (
  | {
      type: 'websocket'
      url: string
      /** Where the device messages are inside each message, e.g. "payload"; empty = the whole message. */
      resultPath?: string
      /** First message after connecting; empty sends the interface's device list. */
      subscribe?: string
      heartbeat?: { interval: number; message: string }
      mapping?: DataSourceMapping
    }
  | {
      type: 'http'
      /** http(s):// or a same-origin path starting with /. */
      url: string
      method: 'GET' | 'POST'
      /** false: request once when the scene opens. Omitted or true: repeat every `interval` seconds. */
      polling?: boolean
      /** Seconds between requests while polling. */
      interval: number
      /** Seconds; omitted = at most 15, and at most the interval while polling. */
      timeout?: number
      params?: Array<{ key: string; value: string }>
      /** No sign-in headers here: see `authRef`. */
      headers?: Array<{ key: string; value: string }>
      /** Where the device messages are in the response, e.g. "data.list"; empty = the whole response. */
      resultPath: string
      /** POST body; empty sends the interface's device list (the WebSocket subscribe message). */
      body?: string
      /** Send the browser's cookies for that site. */
      withCredentials: boolean
      /** Names a credential; the `dataRequestHeaders` prop turns it into headers. */
      authRef?: string
      /** 'auto' (default) treats a `{ code, msg }` failure with HTTP 200 as an error. */
      envelope?: 'auto' | 'off'
      mapping?: DataSourceMapping
    }
  | {
      type: 'static'
      /** deviceId → variable key → value. */
      values: Record<string, Record<string, number | string | boolean>>
    }
)

/** How a response becomes device values; omitted = `{ deviceId, <variable>: value }` rows. */
export interface DataSourceMapping {
  /** One row per device (default), one row per variable, or an object keyed by device id. */
  format?: 'device-row' | 'metric-row' | 'device-map'
  /** Default "deviceId"; empty = the data belongs to the interface's `devices`. */
  deviceField?: string
  valuesPath?: string
  /** metric-row: default "metric". */
  metricField?: string
  /** metric-row: default "value". */
  valueField?: string
  /** Variable key → field name in the response, when they differ. */
  fields?: Record<string, string>
}
