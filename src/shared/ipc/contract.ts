/**
 * Input validation schemas for every invoke channel. Used by the main process
 * before any handler runs (renderer input is never trusted).
 */
import { z } from 'zod'
import {
  CLIENT_CERTS_MAX,
  clientCertificateSchema,
  proxySettingsSchema,
  themeSchema
} from '../schemas/app-config'
import {
  REQUEST_TYPES,
  SCRIPT_FLOWS,
  VARIABLES_MAX,
  authSchema,
  itemNameSchema,
  oauth2AuthSchema,
  keyValueSchema,
  requestScriptsSchema,
  variableSchema
} from '../schemas/collection'
import { historySettingsSchema } from '../schemas/app-config'
import { mockSettingsSchema } from '../schemas/mock'
import { sessionDataSchema } from '../schemas/session'
import { httpRequestSchema } from '../schemas/http-request'
import { anyRequestSchema } from '../schemas/request'
import {
  MAX_WS_MESSAGE_TEXT,
  WS_MESSAGE_FORMATS,
  wsCloseCodeSchema,
  wsRequestSchema
} from '../schemas/ws-request'
import { websocketSettingsSchema } from '../schemas/app-config'
import { workspaceNameSchema, workspaceSettingsSchema } from '../schemas/workspace'
import {
  RUNNER_MAX_CONCURRENCY,
  RUNNER_MAX_DATA_ROWS,
  RUNNER_MAX_DELAY_MS,
  RUNNER_MAX_DURATION_SEC,
  RUNNER_MAX_ITERATIONS
} from '../runner'
import type { ExportFormat, InvokeMap } from './api'
import { INVOKE, type InvokeChannel } from './channels'

const MAX_PATH_LENGTH = 4096

/** Absolute path in either POSIX or Windows form. Resolution happens in main. */
export const absolutePathSchema = z
  .string()
  .min(1)
  .max(MAX_PATH_LENGTH)
  .refine((p) => !p.includes('\0'), 'Path must not contain NUL characters')
  .refine(
    (p) => p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\'),
    'Path must be absolute'
  )

const noInput = z.undefined()

/** Import files are limited to 50 MB (bytes); a JS string of that file is at most this long. */
const MAX_IMPORT_TEXT = 50 * 1024 * 1024

/** Item ids come from the tree the renderer received; paths are never accepted. */
const itemIdSchema = z.string().min(1).max(1024)

const runIdSchema = z.string().min(1).max(100)

/** OAuth 2.0 settings as edited, resolved with the variables of `parentId` (decision 128). */
const oauth2Input = z.strictObject({
  parentId: itemIdSchema.nullable(),
  environmentId: itemIdSchema.nullable(),
  auth: oauth2AuthSchema
})

const variablesSchema = z.array(variableSchema).max(VARIABLES_MAX)

const itemCreateSchema = z
  .strictObject({
    parentId: itemIdSchema.nullable(),
    kind: z.enum(['collection', 'folder', 'request']),
    name: itemNameSchema,
    requestType: z.enum(REQUEST_TYPES).optional()
  })
  .refine((v) => v.kind !== 'request' || v.requestType !== undefined, {
    message: 'requestType is required for requests',
    path: ['requestType']
  })

export const inputSchemas = {
  [INVOKE.appGetInfo]: noInput,
  [INVOKE.appReveal]: z.strictObject({ itemId: itemIdSchema.nullable() }),
  [INVOKE.appGetDefaultWorkspaceDir]: noInput,
  [INVOKE.appSetCloseGuard]: z.strictObject({ dirty: z.boolean() }),
  [INVOKE.appConfirmClose]: noInput,
  [INVOKE.configGet]: noInput,
  [INVOKE.configUpdate]: z.strictObject({
    theme: themeSchema.optional(),
    proxy: proxySettingsSchema.optional(),
    // Not uiSettingsSchema.partial(): its defaults would reset the keys left out.
    ui: z
      .strictObject({
        requestBodyWrap: z.boolean().optional(),
        responseBodyWrap: z.boolean().optional(),
        gitChangesTree: z.boolean().optional(),
        language: z.enum(['system', 'zh-TW', 'en']).optional()
      })
      .optional(),
    history: historySettingsSchema.optional(),
    websocket: websocketSettingsSchema.optional(),
    clientCertificates: z.array(clientCertificateSchema).max(CLIENT_CERTS_MAX).optional(),
    updates: z
      .strictObject({ autoCheck: z.boolean().optional(), autoDownload: z.boolean().optional() })
      .optional()
  }),
  [INVOKE.configCheckClientCertificate]: clientCertificateSchema,
  [INVOKE.updateGetStatus]: noInput,
  [INVOKE.updateCheck]: noInput,
  [INVOKE.updateSkip]: z.strictObject({
    version: z
      .string()
      .regex(/^\d{1,9}\.\d{1,9}\.\d{1,9}$/)
      .nullable()
  }),
  [INVOKE.updateDownload]: noInput,
  [INVOKE.updateCancelDownload]: noInput,
  [INVOKE.updateRestart]: noInput,
  [INVOKE.workspaceGetCurrent]: noInput,
  [INVOKE.workspaceCreate]: z.strictObject({
    name: workspaceNameSchema,
    parentDir: absolutePathSchema
  }),
  [INVOKE.workspaceOpen]: z.strictObject({ path: absolutePathSchema }),
  [INVOKE.workspaceOpenWithDialog]: noInput,
  [INVOKE.workspaceListRecent]: noInput,
  [INVOKE.workspaceRemoveRecent]: z.strictObject({ path: absolutePathSchema }),
  [INVOKE.workspaceRename]: z.strictObject({ name: workspaceNameSchema }),
  [INVOKE.workspaceDelete]: z.strictObject({ path: absolutePathSchema }),
  [INVOKE.workspaceGetSettings]: noInput,
  [INVOKE.workspaceSaveSettings]: workspaceSettingsSchema,
  [INVOKE.workspaceSetScriptTrust]: z.strictObject({ trusted: z.boolean() }),
  [INVOKE.workspaceSetFileTrust]: z.strictObject({ trusted: z.boolean() }),
  [INVOKE.runnerStart]: z.strictObject({
    runId: runIdSchema,
    config: z.strictObject({
      targetId: itemIdSchema,
      itemIds: z.array(itemIdSchema).min(1).max(10_000),
      environmentId: itemIdSchema.nullable(),
      iterations: z.number().int().min(1).max(RUNNER_MAX_ITERATIONS),
      durationSec: z.number().int().min(1).max(RUNNER_MAX_DURATION_SEC).nullable(),
      concurrency: z.number().int().min(1).max(RUNNER_MAX_CONCURRENCY),
      delayMs: z.number().int().min(0).max(RUNNER_MAX_DELAY_MS),
      stopOnFailure: z.boolean(),
      keepBodies: z.boolean(),
      data: z
        .strictObject({
          fileName: z.string().max(1000),
          rows: z
            .array(z.record(z.string().max(1000), z.string().max(1024 * 1024)))
            .min(1)
            .max(RUNNER_MAX_DATA_ROWS)
        })
        .nullable(),
      skipScripts: z.boolean()
    })
  }),
  [INVOKE.runnerCancel]: z.strictObject({ runId: runIdSchema }),
  [INVOKE.runnerRows]: z.strictObject({
    runId: runIdSchema,
    offset: z.number().int().min(0),
    limit: z.number().int().min(1).max(1000),
    failedOnly: z.boolean()
  }),
  [INVOKE.runnerRow]: z.strictObject({ runId: runIdSchema, index: z.number().int().min(0) }),
  [INVOKE.runnerExport]: z.strictObject({ runId: runIdSchema, format: z.enum(['json', 'html']) }),
  [INVOKE.runnerDiscard]: z.strictObject({ runId: runIdSchema }),
  [INVOKE.runnerPickDataFile]: noInput,
  [INVOKE.runtimeList]: noInput,
  [INVOKE.runtimeDelete]: z.strictObject({ name: z.string().min(1).max(200) }),
  [INVOKE.runtimeClear]: noInput,
  [INVOKE.variablesSet]: z.strictObject({
    scope: z.enum(['runtime', 'environment', 'collection']),
    /** Environment / Collection id (null for runtime variables). */
    id: itemIdSchema.nullable(),
    name: z.string().trim().min(1).max(1000),
    value: z.string().max(10 * 1024 * 1024)
  }),
  [INVOKE.dialogSelectDirectory]: z.strictObject({
    title: z.string().max(200).optional(),
    defaultPath: absolutePathSchema.optional()
  }),
  [INVOKE.dialogSelectFile]: z.strictObject({ title: z.string().max(200).optional() }),
  [INVOKE.dialogSaveTextFile]: z.strictObject({
    title: z.string().max(200).optional(),
    defaultName: z.string().min(1).max(200),
    content: z.string().max(512 * 1024 * 1024)
  }),
  [INVOKE.treeGet]: noInput,
  [INVOKE.treeReload]: z.discriminatedUnion('scope', [
    z.strictObject({ scope: z.literal('workspace') }),
    z.strictObject({ scope: z.literal('item'), id: itemIdSchema })
  ]),
  [INVOKE.itemCreate]: itemCreateSchema,
  [INVOKE.itemRename]: z.strictObject({ id: itemIdSchema, name: itemNameSchema }),
  [INVOKE.itemDuplicate]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.itemDelete]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.exampleSave]: z.strictObject({
    requestId: itemIdSchema,
    runId: runIdSchema,
    name: itemNameSchema
  }),
  [INVOKE.exampleGet]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.exampleRename]: z.strictObject({ id: itemIdSchema, name: itemNameSchema }),
  [INVOKE.exampleDelete]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.itemMove]: z.strictObject({
    id: itemIdSchema,
    parentId: itemIdSchema.nullable(),
    index: z.number().int().min(0).max(1_000_000)
  }),
  [INVOKE.requestGet]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.requestSave]: z.strictObject({ id: itemIdSchema, request: anyRequestSchema }),
  [INVOKE.requestSaveAs]: z.strictObject({
    parentId: itemIdSchema,
    name: itemNameSchema,
    request: anyRequestSchema
  }),
  [INVOKE.requestGetInherited]: z.strictObject({ parentId: itemIdSchema.nullable() }),
  [INVOKE.containerGet]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.containerSave]: z.strictObject({
    id: itemIdSchema,
    headers: z.array(keyValueSchema).max(1000),
    auth: authSchema,
    variables: variablesSchema,
    scripts: requestScriptsSchema,
    scriptFlow: z.enum(SCRIPT_FLOWS)
  }),
  [INVOKE.httpSend]: z.strictObject({
    runId: runIdSchema,
    requestId: itemIdSchema.nullable(),
    parentId: itemIdSchema.nullable(),
    environmentId: itemIdSchema.nullable(),
    request: httpRequestSchema,
    skipScripts: z.boolean().optional()
  }),
  [INVOKE.httpCancel]: z.strictObject({ runId: runIdSchema }),
  [INVOKE.httpGetBody]: z.strictObject({ runId: runIdSchema }),
  [INVOKE.httpSaveResponse]: z.strictObject({ runId: runIdSchema }),
  [INVOKE.httpResolve]: z.strictObject({
    parentId: itemIdSchema.nullable(),
    environmentId: itemIdSchema.nullable(),
    request: httpRequestSchema,
    revealSecrets: z.boolean()
  }),
  [INVOKE.httpCheckTls]: z.strictObject({
    parentId: itemIdSchema.nullable(),
    environmentId: itemIdSchema.nullable(),
    url: z.string().max(64 * 1024),
    useProxy: z.boolean(),
    refreshCcadb: z.boolean().optional()
  }),
  [INVOKE.mockList]: noInput,
  [INVOKE.mockGet]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.mockCreate]: z.strictObject({
    name: itemNameSchema,
    fromCollectionId: itemIdSchema.nullable()
  }),
  [INVOKE.mockSave]: z.strictObject({ id: itemIdSchema, settings: mockSettingsSchema }),
  [INVOKE.mockRename]: z.strictObject({ id: itemIdSchema, name: itemNameSchema }),
  [INVOKE.mockDuplicate]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.mockDelete]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.mockStart]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.mockStop]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.mockStatuses]: noInput,
  [INVOKE.cookiesList]: noInput,
  [INVOKE.cookiesDelete]: z.strictObject({
    name: z.string().max(4096),
    domain: z.string().max(1024),
    path: z.string().max(4096)
  }),
  [INVOKE.cookiesClear]: z.strictObject({ domain: z.string().max(1024).nullable() }),
  [INVOKE.authOAuth2Status]: oauth2Input,
  [INVOKE.authOAuth2Obtain]: oauth2Input,
  [INVOKE.authOAuth2Cancel]: oauth2Input,
  [INVOKE.authOAuth2Clear]: oauth2Input,
  [INVOKE.transferImportFile]: noInput,
  [INVOKE.transferImportText]: z.strictObject({
    fileName: z.string().max(1000),
    text: z.string().max(MAX_IMPORT_TEXT)
  }),
  [INVOKE.transferImportBrunoFolder]: noInput,
  [INVOKE.gitStatus]: noInput,
  [INVOKE.gitInit]: noInput,
  [INVOKE.gitIdentity]: noInput,
  [INVOKE.gitSetIdentity]: z.strictObject({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().min(1).max(200),
    global: z.boolean()
  }),
  [INVOKE.gitCommit]: z.strictObject({
    paths: z.array(z.string().min(1).max(4096)).min(1).max(10_000),
    message: z.string().trim().min(1).max(10_000)
  }),
  [INVOKE.gitDiscard]: z.strictObject({ path: z.string().min(1).max(4096) }),
  [INVOKE.gitDiff]: z.strictObject({ path: z.string().min(1).max(4096) }),
  [INVOKE.gitBranches]: noInput,
  [INVOKE.gitSwitch]: z.strictObject({ name: z.string().min(1).max(255), remote: z.boolean() }),
  [INVOKE.gitCreateBranch]: z.strictObject({ name: z.string().trim().min(1).max(255) }),
  [INVOKE.gitRemote]: noInput,
  [INVOKE.gitSetRemote]: z.strictObject({ url: z.string().trim().min(1).max(2048) }),
  [INVOKE.gitFetch]: noInput,
  [INVOKE.gitPull]: noInput,
  [INVOKE.gitPush]: noInput,
  [INVOKE.gitResolve]: z.strictObject({
    path: z.string().min(1).max(4096),
    how: z.enum(['ours', 'theirs', 'resolved'])
  }),
  [INVOKE.gitAbortMerge]: noInput,
  [INVOKE.gitFinishMerge]: noInput,
  [INVOKE.gitOpenFile]: z.strictObject({ path: z.string().min(1).max(4096) }),
  [INVOKE.gitLog]: z.strictObject({ skip: z.number().int().min(0).max(10_000_000) }),
  [INVOKE.gitCommitDetail]: z.strictObject({ hash: z.string().regex(/^[0-9a-f]{7,64}$/) }),
  [INVOKE.gitCommitDiff]: z.strictObject({
    hash: z.string().regex(/^[0-9a-f]{7,64}$/),
    path: z.string().min(1).max(4096)
  }),
  [INVOKE.gitAnswerPrompt]: z.strictObject({
    id: z.string().min(1).max(100),
    value: z.string().max(10_000).nullable()
  }),
  [INVOKE.transferImportBrunoCollections]: z.strictObject({
    scanId: z.string().min(1).max(100),
    paths: z.array(z.string().max(4096)).min(1).max(200)
  }),
  [INVOKE.transferExport]: z.strictObject({
    id: itemIdSchema,
    format: z.enum([
      'postman',
      'bruno',
      'bruno-yaml',
      'openapi-html',
      'openapi-json'
    ] satisfies ExportFormat[]),
    environmentId: itemIdSchema.nullable()
  }),
  [INVOKE.envList]: noInput,
  [INVOKE.envGet]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.envCreate]: z.strictObject({ name: itemNameSchema }),
  [INVOKE.envSave]: z.strictObject({
    id: itemIdSchema,
    name: itemNameSchema,
    variables: variablesSchema
  }),
  [INVOKE.envDuplicate]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.envDelete]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.historyList]: noInput,
  [INVOKE.historyDelete]: z.strictObject({ id: itemIdSchema }),
  [INVOKE.historyClear]: noInput,
  [INVOKE.historyGetUsage]: noInput,
  [INVOKE.sessionGet]: noInput,
  [INVOKE.sessionSave]: sessionDataSchema,
  [INVOKE.wsConnect]: z.strictObject({
    connectionId: runIdSchema,
    requestId: itemIdSchema.nullable(),
    parentId: itemIdSchema.nullable(),
    environmentId: itemIdSchema.nullable(),
    request: wsRequestSchema
  }),
  [INVOKE.wsSend]: z.strictObject({
    connectionId: runIdSchema,
    parentId: itemIdSchema.nullable(),
    environmentId: itemIdSchema.nullable(),
    format: z.enum(WS_MESSAGE_FORMATS),
    content: z.string().max(MAX_WS_MESSAGE_TEXT)
  }),
  [INVOKE.wsPing]: z.strictObject({ connectionId: runIdSchema }),
  [INVOKE.wsDisconnect]: z.strictObject({
    connectionId: runIdSchema,
    code: wsCloseCodeSchema.optional(),
    reason: z.string().max(123).optional()
  })
} as const satisfies Record<InvokeChannel, z.ZodType>

export type InputOf<C extends InvokeChannel> = z.output<(typeof inputSchemas)[C]>

// Compile-time guarantee that each validated input satisfies the declared API input type.
type InputsMatch = {
  [C in InvokeChannel]: InputOf<C> extends InvokeMap[C]['input'] ? true : never
}
export const inputSchemasMatchApi: InputsMatch[InvokeChannel] = true
