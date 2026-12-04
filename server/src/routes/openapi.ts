import { cancelRequestSchema, createRequestSchema, reopenRequestSchema, updateRequestBoardSchema, updateRequestSchema } from "@paperclipai/shared"; // Fork (Talepler)
import { MUSE_ASSET_VERSION, museStopBoundarySchema, museDetectorCleanupAttestationSchema, createGrokInvitationSchema, configureGrokRoutineSchema, verifyGrokRoutineSchema, recoverGrokRoutineSchema, pairGrokBindingSchema, stopGrokWorkSchema, retryGrokDeliverySchema, updateFastResponseSchema } from "@paperclipai/shared";
import { slackTestMessageSchema, slackTestMessageResultSchema, slackManagerAuthorizationSchema, slackSetupOptionsSchema, slackManagedProvisionSchema, slackManagedResultSchema, slackRegistrationSchema, slackSetupActionSchema, slackInstallAuthorizationSchema, slackRegistrationStateSchema, slackAppConfigurationSchema, slackAvatarStateSchema, slackAccountStateSchema } from "@paperclipai/shared";
import { experimentalApiMetadata } from "./experimental-api-metadata.js";
import { agentCaseHandoffSchema, caseWorkflowDocumentTextSchema, doneCaseHandoffSchema, createWorkflowSchema, updateWorkflowSchema, listWorkflowsSchema, readWorkflowQuerySchema } from "@paperclipai/shared";
import {
  experimentalApiPaths,
  experimentalApiQueries,
} from "./experimental-api-paths.js";
import { Router } from "express";
import { subscriptionPriceSchema, mergeSubscriptionsSchema } from "@paperclipai/shared";
// Fork (finance): request schemas and device constants of the Finans routes (routes/business-finance*.ts).
import { businessFinanceEmptyBodySchema, businessFinanceSettingsUpdateSchema, businessSourceCreateSchema, businessSourceUpdateSchema } from "@paperclipai/shared";
import {
  BUSINESS_DEVICE_HEADERS,
  BUSINESS_DEVICE_KIT_COMMAND,
  BUSINESS_DEVICE_MAX_SKEW_SECONDS,
  BUSINESS_DEVICE_SIGNATURE_VERSION,
  businessDeviceCheckSchema,
  businessDeviceIngestSchema,
  businessDeviceReportSchema,
  businessDeviceRotateSchema,
  businessDeviceSetupStartSchema,
  businessSourceActivateSchema,
  businessSourceConnectSchema,
  businessSourceDisconnectSchema,
  businessSourceResendSchema,
  // Fork (finance) AdMob (doc/business-finance.md §8.10.2): "Google'a bağlan".
  BUSINESS_ADMOB_OAUTH_SCOPE,
  BUSINESS_GOOGLE_OAUTH_RESULTS,
  businessGoogleOauthStartSchema,
} from "@paperclipai/shared";
// Fork (finance): request schemas of the phase 1b Finans routes (areas, ledger, rates, budgets, cards, summaries).
import {
  BUSINESS_ENTRIES_MAX_RANGE_DAYS,
  businessAreaCreateSchema,
  businessAreasQuerySchema,
  businessAreaTemplateSchema,
  businessAreaUpdateSchema,
  businessBudgetCopyMonthSchema,
  businessBudgetDraftSchema,
  businessBudgetOverrunSchema,
  businessBudgetRequestSchema,
  businessBudgetSetSchema,
  businessConnectionAskSchema,
  businessEntriesQuerySchema,
  businessEntryCreateSchema,
  businessEntryVoidSchema,
  businessFxRatesQuerySchema,
  businessFxRatesSetSchema,
  businessMonthQuerySchema,
} from "@paperclipai/shared";
// Fork (finance): request schemas of the phase 2 Finans routes (returns, campaign mapping, stop cards, campaign money).
import {
  BUSINESS_VERDICTS,
  businessCampaignBudgetSetSchema,
  businessCampaignMoneySettingsSchema,
  businessCampaignStopSchema,
  businessCampaignsQuerySchema,
  businessCampaignUpdateSchema,
  businessReturnsQuerySchema,
  businessForecastProposalQuerySchema,
} from "@paperclipai/shared";
// Fork (finance) AppsFlyer (doc/business-finance.md §8.9): the attribution read's query and limits.
import { BUSINESS_APPSFLYER_TESTS_PER_MINUTE, BUSINESS_ATTRIBUTION_TOP_CAMPAIGNS, businessAttributionQuerySchema } from "@paperclipai/shared";
// Fork (finance): request schemas of the phase 3 Finans routes (month close, cash view; beyond 60 days uses Getiri's query).
import {
  BUSINESS_CASH_BALANCE_MAX_AGE_DAYS,
  BUSINESS_CASH_HORIZON_MONTHS,
  BUSINESS_LONG_TERM_MIN_HISTORY_DAYS,
  businessCashBalanceSchema,
  businessCashQuerySchema,
  businessMonthReopenSchema,
} from "@paperclipai/shared";
// Fork: request schemas of the rooms, roadmap, release, creative, agent permission and password reset routes.
import {
  AGENT_WORK_BLOCKED_LIST_LIMIT,
  AGENT_WORK_PLAN_LIMIT,
  CREATIVE_ITEM_KINDS,
  CREATIVE_STAGES,
  DEPARTMENT_FLOW_WAIT_MAX_LIMIT,
  ISSUE_RELEASE_TAGS_MAX_IDS,
  PERFORMANCE_SUBJECT_KINDS,
  RELEASE_NOTE_GOOGLE_PLAY_BODY_MAX,
  RELEASE_NOTE_STORE_BODY_MAX,
  ROADMAP_ITEM_KINDS,
  ROADMAP_UNASSIGNED_OFFSET_MAX,
  ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT,
  applyOrganizationPresetSchema,
  approveReleaseNoteSchema,
  archiveDepartmentSchema,
  reorderDepartmentsSchema,
  setDepartmentCategoriesSchema,
  completePasswordResetSchema,
  createCompanyIntegrationDefinitionSchema,
  createCreativeCommentSchema,
  setCreativeMediaVerdictSchema,
  createCreativeItemSchema,
  createCreativeVersionSchema,
  createDepartmentSchema,
  createDepartmentStandingRuleSchema,
  createDesignScreenSchema,
  createDesignScreenCommentSchema,
  createRoadmapItemSchema,
  generateInternalReleaseNoteSchema,
  grantAgentIntegrationSchema,
  issueWaitReasonInputSchema,
  recordPerformanceMetricsSchema,
  releaseWorkIssueUpdateFields,
  rotateAgentIntegrationSchema,
  setDecisionCategoryRoutesSchema,
  setDepartmentAgentManagerSchema,
  setDepartmentAgentsSchema,
  setDepartmentMembersSchema,
  setDepartmentProjectsSchema,
  setIssueRoadmapItemSchema,
  setRoadmapChecklistStepSchema,
  setProjectDesignRolesSchema,
  updateCompanyIntegrationDefinitionSchema,
  updateCreativeItemSchema,
  updateCreativeVersionSchema,
  updateDepartmentSchema,
  updateDepartmentStandingRuleSchema,
  updateDesignScreenSchema,
  updateInternalReleaseNoteSchema,
  updateRoadmapItemSchema,
  upsertStoreReleaseNoteSchema,
} from "@paperclipai/shared";
import { z } from "zod";
import {
  gitHubRepositoryPageQuerySchema,
  toggleAllGitHubRepositoriesSchema,
  createAiConnectionSchema,
  updateDecisionModelSchema,
  updatePromptInjectionPreventionSchema,
  updateAgentObservabilitySchema,
  agentObservabilityRevisionSchema,
  agentObservabilityCaptureSchema,
  agentObservabilityDestinationSchema,
  aiConnectionPoolConfigSchema,
  aiProviderSchema,
  replaceAiConnectionPoolSchema,
  createAiAccountHostSchema,
  updateAiAccountHostSchema,
  setAiAccountHostEnvironmentsSchema,
  // Fork: the Claude account pool, execution devices and waits.
  AI_ACCOUNT_INCOMPATIBLE_REASONS,
  createMyAiAccountSchema,
  linkDeviceTargetSchema,
  replaceAiAccountCredentialSchema,
  setAgentAiAccountSchema,
  setCompanyAiAccountOrderSchema,
  setAgentCodexFallbackSchema,
  updateExecutionDeviceSchema,
  updateExecutionWaitSettingsSchema,
  updateInstanceAiAccountSchema,
  updateMyAiAccountSchema,
  type AiAccountIncompatibleErrorDetails,
  type AiAccountInUseErrorDetails,
  type DeviceAccountLimitErrorDetails,
  aiConnectionLoginIntentSchema,
  localAiConnectionSchema,
  localAiLoginStartSchema,
  browserCodeSchema,
  emailEndpointSetupSchema,
  emailConnectionSchema,
  emailAddressCheckSchema,
  emailSendSchema,
  browserUseControlSchema,
  browserUseSettingsSchema,
  browserUseViewportSchema,
  browserUseViewerSchema,
  startVoiceSessionSchema, voiceCallbackPreferenceSchema, voicePhoneConfigurationSchema, voiceInboundDecisionSchema, VOICE_SESSION_STATES,
  slackToolCallSchema,
  slackSearchConfigSchema,
  // Agent
  submitAgentCommentarySchema,
  agentCommentaryQuerySchema,
  AGENT_PALETTE_IDS,
  AGENT_AVATAR_SIZES,
  CHARACTER_STATES,
  agentAppearanceSchema,
  setAgentAvatarSchema,
  createAgentSchema,
  createAgentHireSchema,
  updateAgentSchema,
  updatePrimaryAgentSchema,
  updateAgentPermissionsSchema,
  updateAgentInstructionsPathSchema,
  updateAgentInstructionsBundleSchema,
  upsertAgentInstructionsFileSchema,
  restoreAgentInstructionSchema,
  resolveAgentInstructionCandidateSchema,
  createAgentKeySchema,
  builtInAgentEmptyMutationSchema,
  builtInAgentProvisionSchema,
  generateSummarySlotSchema,
  writeSummarySlotSchema,
  createStatusCardSchema,
  patchStatusCardSchema,
  refreshStatusCardSchema,
  writeStatusCardQuerySchema,
  writeStatusCardSummarySchema,
  wakeAgentSchema,
  resetAgentSessionSchema,
  agentSkillSyncSchema,
  testAdapterEnvironmentSchema,
  // Issue
  createIssueSchema,
  setIssueTitleSchema,
  updateIssueSchema,
  stalledReviewDecisionSchema,
  createIssueLabelSchema,
  addIssueCommentSchema,
  checkoutIssueSchema,
  linkIssueApprovalSchema,
  createIssueWorkProductSchema,
  updateIssueWorkProductSchema,
  upsertIssueDocumentSchema,
  restoreIssueDocumentRevisionSchema,
  upsertIssueFeedbackVoteSchema,
  upsertIssueWatchdogSchema,
  runnerGoalActionRequestSchema,
  selectTaskWorkspaceSchema,
  prepareWorkspaceRepositorySchema,
  // Project
  createProjectSchema,
  updateProjectSchema,
  addProjectAccessMemberSchema,
  createProjectWorkspaceSchema,
  updateProjectWorkspaceSchema,
  // Company
  createCompanySchema,
  updateCompanySchema,
  updateCompanyBrandingSchema,
  companyArtifactsQuerySchema,
  companyArtifactsResponseSchema,
  // Decisions
  addDecisionQueueItemSchema,
  createDecisionQueueSchema,
  createDecisionArchiveProposalSchema,
  decisionAttentionSourceKindSchema,
  decisionInputsSchema,
  decisionOptionsSchema,
  removeDecisionQueueItemSchema,
  updateDecisionQueueSchema,
  updateDecisionTriageSchema,
  updateDecisionRetentionSchema,
  // Routine
  createRoutineSchema,
  updateRoutineSchema,
  createRoutineTriggerSchema,
  updateRoutineTriggerSchema,
  rotateRoutineTriggerSecretSchema,
  runRoutineSchema,
  // Folders
  createFolderSchema,
  ensureMySkillFolderSchema,
  folderKindSchema,
  moveFolderItemSchema,
  moveFolderSchema,
  updateFolderSchema,
  // Goal
  createGoalSchema,
  updateGoalSchema,
  // Secret
  createSecretSchema,
  updateSecretSchema,
  rotateSecretSchema,
  rotateUserSecretValueSchema,
  createUserSecretDefinitionSchema,
  updateUserSecretDefinitionSchema,
  createUserSecretValueSchema,
  updateUserSecretValueSchema,
  // Approval
  createApprovalSchema,
  resolveApprovalSchema,
  requestApprovalRevisionSchema,
  resubmitApprovalSchema,
  addApprovalCommentSchema,
  // Cost / budget
  createCostEventSchema,
  createFinanceEventSchema,
  updateBudgetSchema,
  upsertBudgetPolicySchema,
  resolveBudgetIncidentSchema,
  repairAccountingSchema,
  retryAccountingSchema,
  importBillingInvoiceSchema,
  importProviderCostsSchema,
  adjustCostSchema,
  // Sidebar
  upsertSidebarOrderPreferenceSchema,
  // Announcements
  announcementIdSchema,
  announcementSchema,
  dismissAnnouncementSchema,
  // Execution workspaces
  reconcileExecutionWorkspaceBranchSchema,
  updateExecutionWorkspaceSchema,
  workspaceOverviewQuerySchema,
  workspaceRuntimeControlTargetSchema,
  // Environments
  createEnvironmentSchema,
  cancelEnvironmentCustomImageSetupSessionSchema,
  createEnvironmentCustomImageTerminalSessionTokenSchema,
  environmentCustomImageSetupSessionSchema,
  environmentCustomImageTerminalSessionTokenSchema,
  environmentCustomImageTemplateSchema,
  finishEnvironmentCustomImageSetupSessionSchema,
  relinkEnvironmentCustomImageTemplateSchema,
  updateEnvironmentSchema,
  probeEnvironmentConfigSchema,
  startEnvironmentCustomImageSetupSessionSchema,
  // Company skills
  skillSourceDiscoverySchema,
  skillSourcePreviewSchema,
  skillSourceCreateSchema,
  skillSourceSelectionSchema,
  skillSourceSettingsSchema,
  skillSourceBranchesQuerySchema,
  projectSkillSourceAdoptSchema,
  companySkillCreateSchema,
  companySkillFileDeleteSchema,
  companySkillFileUpdateSchema,
  companySkillImportSchema,
  companySkillProjectBrowseRequestSchema,
  companySkillProjectBrowseResultSchema,
  companySkillProjectScanRequestSchema,
  companySkillProjectScanResultSchema,
  companySkillRenameResultSchema,
  companySkillRenameSchema,
  companySkillTestInputCreateSchema,
  companySkillTestInputUpdateSchema,
  companySkillTestRunCreateSchema,
  companySkillTestRunListQuerySchema,
  companySkillTestRunTemplateCreateSchema,
  companySkillTestRunTemplateUpdateSchema,
  evaluateSkillPolicySchema,
  replaceSkillPolicySchema,
  updateInboxAgentPolicySchema,
  // Issue tree
  createIssueTreeHoldSchema,
  previewIssueTreeControlSchema,
  releaseIssueTreeHoldSchema,
  // Issue interactions
  createIssueThreadInteractionSchema,
  createChildIssueSchema,
  acceptIssueThreadInteractionSchema,
  resolveConfirmationFromCommentSchema,
  rejectIssueThreadInteractionSchema,
  respondIssueThreadInteractionSchema,
  skipIssueThreadInteractionSchema,
  submitIssueThreadInteractionVerdictsSchema,
  withdrawIssueThreadInteractionSchema,
  // Auth / profile
  updateCurrentUserProfileSchema,
  // Company portability (legacy routes)
  companyPortabilityExportSchema,
  companyPortabilityPreviewSchema,
  companyPortabilityImportSchema,
  // Access / membership
  acceptInviteSchema,
  createCompanyInviteSchema,
  createOpenClawInvitePromptSchema,
  claimJoinRequestApiKeySchema,
  createCliAuthChallengeSchema,
  resolveCliAuthChallengeSchema,
  createBoardApiKeySchema,
  updateCompanyMemberSchema,
  updateCompanyMemberWithPermissionsSchema,
  archiveCompanyMemberSchema,
  updateMemberPermissionsSchema,
  updateUserCompanyAccessSchema,
  // Instance settings
  patchInstanceGeneralSettingsSchema,
  patchInstanceExperimentalSettingsSchema,
  patchInstanceSettingsSchema,
  startTaskDrainRequestSchema,
  // Resource memberships
  updateDocumentResourceMembershipSchema,
  updateResourceMembershipSchema,
  // Document annotations
  createDocumentAnnotationCommentSchema,
  createDocumentAnnotationThreadSchema,
  updateDocumentAnnotationThreadSchema,
  // Issue recovery and decomposition
  createAcceptedPlanDecompositionSchema,
  resolveIssueRecoveryActionSchema,
  recoverWorkspaceSchema,
  taskRetrySchema,
  retryWorkspaceExportSchema,
  reconstructWorkspaceSchema,
  resumeWorkspaceFinalizationSchema,
  cancelIssueThreadInteractionSchema,
  // Secret provider configs and remote import
  createSecretProviderConfigSchema,
  updateSecretProviderConfigSchema,
  secretProviderConfigDiscoveryPreviewSchema,
  remoteSecretImportPreviewSchema,
  remoteSecretImportSchema,
  workspaceFileAvailabilityRequestSchema,
  workspaceFileAvailabilityResponseSchema,
  workspaceFileListQuerySchema,
  workspaceFileResourceQuerySchema,
  // Tool access
  connectToolAppSchema,
  configureRailwaySshSchema,
  createToolApplicationSchema,
  updateToolApplicationSchema,
  createToolConnectionSchema,
  createConnectionGrantDelegationSchema,
  connectionTokenRequestSchema,
  startConnectionAuthorizationSchema,
  createToolStdioCommandTemplateSchema,
  disableToolStdioCommandTemplateSchema,
  finalizeOAuthAccessSchema,
  finishToolAppSchema,
  reconnectToolAppSchema,
  startToolOAuthSchema,
  updateToolConnectionSchema,
  putToolConnectionInstallsSchema,
  toolConnectionTestCallSchema,
  createToolPolicySchema,
  duplicateToolPolicySchema,
  createToolProfileBindingForProfileSchema,
  createToolProfileEntryForProfileSchema,
  createToolProfileWithEntriesSchema,
  deleteToolProfileSchema,
  duplicateToolProfileSchema,
  reorderToolPoliciesSchema,
  reviewToolProfileNewToolsSchema,
  updateToolPolicySchema,
  updateToolProfileEntrySchema,
  updateToolProfileWithEntriesSchema,
  createToolTrustRuleFromActionRequestSchema,
  revokeToolTrustRuleSchema,
  unbindToolProfileBindingSchema,
  importMcpJsonSchema,
  mcpConsentSchema,
  toolPolicyTestRequestSchema,
  createToolMcpGatewaySchema,
  completeConnectionIntentSchema,
  connectionRequestInputSchema,
  connectionsSearchInputSchema,
  declineConnectionIntentSchema,
  startClaudeSetupTokenSessionRequestSchema,
  submitBrowserCodeRequestSchema,
  claudeSetupTokenSessionResponseSchema,
  claudeSetupTokenSessionPromptSchema,
  claudeSetupTokenSessionOwnerResponseSchema,
  claudeSetupTokenCompletionResponseSchema,
  claudeOAuthTokenStatusResponseSchema,
  startAdapterAuthSessionRequestSchema,
  // Chat channels
  githubChatConfigurationSchema,
  githubReviewAssessmentSchema,
  updateGitHubChatConfigurationSchema,
  chatDeliveryStateSchema,
  chatEndpointStatusSchema,
  chatIdentityLinkStatusSchema,
  chatProviderSchema,
  CHAT_FILE_TRANSFER_PHASES,
  chatPublicationStateSchema,
  chatResourceAvailabilitySchema,
  configureChatEndpointSchema,
  confirmChatIdentityLinkSchema,
  createChatEndpointSchema,
  createChatIdentityLinkIntentSchema,
  inspectPhotonProjectSchema,
  photonProjectIdSchema,
  photonLineIdSchema,
  publishChatPublicationSchema,
  resolveChatActionSchema,
  resolveChatPublicationSchema,
  replaceChatEndpointResourcesSchema,
  updateChatEndpointSchema,
} from "@paperclipai/shared";
import { aggregatorAppsSyncSchema, aggregatorAppsRefreshSchema, arcadeDiscoverySetupSchema } from "@paperclipai/shared/aggregator-apps";
import { composioAppsSyncSchema, composioAppsRefreshSchema, composioAppSetupSchema, composioAppAccountSchema } from "@paperclipai/shared/composio-app-setup";
import {
  COMPANY_IMPORT_TRANSFERS_API_PATH,
  companyImportTransferDeclarationSchema,
} from "@paperclipai/shared/company-import-transfer";

type JsonSchema = Record<string, unknown>;
type OpenApiResponse = Record<string, unknown>;
type OpenApiPathRegistration = {
  method: string;
  path: string;
  request?: {
    params?: z.ZodTypeAny;
    query?: z.ZodTypeAny;
    body?: {
      content: Record<string, { schema: unknown }>;
      required?: boolean;
    };
  };
  responses?: Record<string, OpenApiResponse>;
  [key: string]: unknown;
};

// Zod 4 stores each schema definition on `_def` with a lowercase `type`
// discriminator and moves the wrapped members onto that def. This loose view
// lets the converter read those members, because Zod 4 does not export a
// public type for every internal def shape.
type ZodDefAny = Record<string, unknown> & { type: string };

const zodDef = (schema: z.ZodTypeAny): ZodDefAny =>
  schema._def as unknown as ZodDefAny;
const zodTypeName = (schema: z.ZodTypeAny): string => zodDef(schema).type;

function unwrapSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  const def = zodDef(schema);
  if (
    def.type === "optional" ||
    def.type === "default" ||
    def.type === "catch"
  ) {
    return unwrapSchema(def.innerType as z.ZodTypeAny);
  }
  // A `.transform()` or `.pipe()` becomes a pipe. Read the input schema so the
  // published contract describes the value a client sends.
  if (def.type === "pipe") {
    return unwrapSchema(def.in as z.ZodTypeAny);
  }
  return schema;
}

function isOptionalSchema(schema: z.ZodTypeAny): boolean {
  const def = zodDef(schema);
  if (
    def.type === "optional" ||
    def.type === "default" ||
    def.type === "catch"
  ) {
    return true;
  }
  if (def.type === "pipe") {
    return isOptionalSchema(def.in as z.ZodTypeAny);
  }
  if (def.type === "nullable") {
    return isOptionalSchema(def.innerType as z.ZodTypeAny);
  }
  return false;
}

// Zod 4 stores each check as an object with a `_zod.def` that carries a `check`
// name and the check members. Read that def to describe the constraint.
function checkDef(check: unknown): Record<string, unknown> | undefined {
  return (check as { _zod?: { def?: Record<string, unknown> } })._zod?.def;
}

function applyStringChecks(
  jsonSchema: JsonSchema,
  checks: ReadonlyArray<unknown>,
) {
  for (const check of checks) {
    const def = checkDef(check);
    if (!def) continue;
    if (def.check === "min_length") jsonSchema.minLength = def.minimum;
    else if (def.check === "max_length") jsonSchema.maxLength = def.maximum;
    else if (def.check === "string_format") {
      if (def.format === "email") jsonSchema.format = "email";
      else if (def.format === "url") jsonSchema.format = "uri";
      // Zod 3 `.uuid()` maps to `.guid()` in zod 4 to keep the loose UUID
      // format. Publish both as the OpenAPI `uuid` format so the spec does not
      // change.
      else if (def.format === "uuid" || def.format === "guid")
        jsonSchema.format = "uuid";
      else if (def.format === "datetime") jsonSchema.format = "date-time";
      // Zod 4 stores a `.regex()` pattern as a `RegExp`; publish its source.
      else if (def.format === "regex") {
        if (def.pattern instanceof RegExp)
          jsonSchema.pattern = def.pattern.source;
        else if (typeof def.pattern === "string")
          jsonSchema.pattern = def.pattern;
      }
    }
  }
}

function applyNumberChecks(
  jsonSchema: JsonSchema,
  checks: ReadonlyArray<unknown>,
) {
  for (const check of checks) {
    const def = checkDef(check);
    if (!def) continue;
    // `.int()` records a number-format check such as `safeint`.
    if (def.check === "number_format") {
      if (typeof def.format === "string" && def.format.includes("int")) {
        jsonSchema.type = "integer";
      }
    } else if (def.check === "greater_than") {
      jsonSchema.minimum = def.value;
      if (!def.inclusive) jsonSchema.exclusiveMinimum = true;
    } else if (def.check === "less_than") {
      jsonSchema.maximum = def.value;
      if (!def.inclusive) jsonSchema.exclusiveMaximum = true;
    }
  }
}

function zodToOpenApiSchema(schema: z.ZodTypeAny): JsonSchema {
  const unwrapped = unwrapSchema(schema);
  const def = zodDef(unwrapped);
  const typeName = def.type;

  if (typeName === "string") {
    const jsonSchema: JsonSchema = { type: "string" };
    applyStringChecks(jsonSchema, (def.checks as unknown[]) ?? []);
    return jsonSchema;
  }

  if (typeName === "number") {
    const jsonSchema: JsonSchema = { type: "number" };
    applyNumberChecks(jsonSchema, (def.checks as unknown[]) ?? []);
    return jsonSchema;
  }

  if (typeName === "boolean") return { type: "boolean" };
  if (typeName === "date") return { type: "string", format: "date-time" };
  if (typeName === "any" || typeName === "unknown") return {};

  if (typeName === "literal") {
    const values = def.values as unknown[];
    return { type: typeof values[0], enum: values };
  }

  // Zod 4 merges string enums and native enums into one `enum` type and stores
  // the members on `entries`. A pure string enum keeps `type: "string"`; a
  // native enum can hold numbers, so it publishes the values without a type.
  if (typeName === "enum") {
    const values = Array.from(
      new Set(
        Object.values(def.entries as Record<string, unknown>).filter(
          (value) => typeof value === "string" || typeof value === "number",
        ),
      ),
    );
    if (values.every((value) => typeof value === "string")) {
      return { type: "string", enum: values };
    }
    return { enum: values };
  }

  if (typeName === "array") {
    return {
      type: "array",
      items: zodToOpenApiSchema(def.element as z.ZodTypeAny),
    };
  }

  if (typeName === "record") {
    return {
      type: "object",
      additionalProperties: zodToOpenApiSchema(def.valueType as z.ZodTypeAny),
    };
  }

  if (typeName === "nullable") {
    return {
      ...zodToOpenApiSchema(def.innerType as z.ZodTypeAny),
      nullable: true,
    };
  }

  // Zod 4 represents a plain union and a discriminated union as one `union`
  // type with the members on `options`.
  if (typeName === "union") {
    return {
      oneOf: (def.options as z.ZodTypeAny[]).map((option) =>
        zodToOpenApiSchema(option),
      ),
    };
  }

  if (typeName === "intersection") {
    return {
      allOf: [
        zodToOpenApiSchema(def.left as z.ZodTypeAny),
        zodToOpenApiSchema(def.right as z.ZodTypeAny),
      ],
    };
  }

  if (typeName === "object") {
    const shape = def.shape as Record<string, z.ZodTypeAny>;
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(shape)) {
      properties[key] = zodToOpenApiSchema(value);
      if (!isOptionalSchema(value)) required.push(key);
    }
    const jsonSchema: JsonSchema = { type: "object", properties };
    if (required.length > 0) jsonSchema.required = required;
    // A `.strict()` Zod object forbids an unknown key. Zod 4 records that as a
    // `never` catchall. Publish the constraint as `additionalProperties: false`,
    // so a client, a gateway, or a handler that treats the contract as
    // authoritative rejects an extra property too.
    const catchall = def.catchall as z.ZodTypeAny | undefined;
    if (catchall && zodDef(catchall).type === "never") {
      jsonSchema.additionalProperties = false;
    }
    return jsonSchema;
  }

  return {};
}

function normalizeContent(content: Record<string, { schema: unknown }>) {
  return Object.fromEntries(
    Object.entries(content).map(([contentType, media]) => [
      contentType,
      {
        ...media,
        schema: isZodSchema(media.schema)
          ? zodToOpenApiSchema(media.schema)
          : media.schema,
      },
    ]),
  );
}

function isZodSchema(value: unknown): value is z.ZodTypeAny {
  return Boolean(
    value &&
    typeof value === "object" &&
    "_def" in value &&
    typeof (value as z.ZodTypeAny).safeParse === "function",
  );
}

function normalizeResponses(responses: Record<string, OpenApiResponse> = {}) {
  return Object.fromEntries(
    Object.entries(responses).map(([status, response]) => {
      const content = response.content as
        Record<string, { schema: unknown }> | undefined;
      return [
        status,
        content
          ? {
              ...response,
              content: normalizeContent(content),
            }
          : response,
      ];
    }),
  );
}

function parametersFromSchema(
  schema: z.ZodTypeAny,
  location: "path" | "query",
) {
  const objectSchema = unwrapSchema(schema);
  if (zodTypeName(objectSchema) !== "object") return [];
  const shape = zodDef(objectSchema).shape as Record<string, z.ZodTypeAny>;
  return Object.entries(shape).map(([name, value]) => ({
    name,
    in: location,
    required: location === "path" ? true : !isOptionalSchema(value),
    schema: zodToOpenApiSchema(value),
  }));
}

class OpenAPIRegistry {
  private readonly schemas: Record<string, JsonSchema> = {};
  private readonly paths: Array<OpenApiPathRegistration> = [];

  register(name: string, schema: z.ZodTypeAny) {
    this.schemas[name] = zodToOpenApiSchema(schema);
    return { $ref: `#/components/schemas/${name}` };
  }

  registerPath(pathRegistration: OpenApiPathRegistration) {
    this.paths.push(pathRegistration);
  }

  buildPaths() {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const { method, path, request, responses, ...operation } of this
      .paths) {
      const normalizedOperation: Record<string, unknown> = {
        ...operation,
        responses: normalizeResponses(responses),
      };
      if (request?.params) {
        normalizedOperation.parameters = parametersFromSchema(
          request.params,
          "path",
        );
      }
      if (request?.query) {
        normalizedOperation.parameters = [
          ...((normalizedOperation.parameters as unknown[]) ?? []),
          ...parametersFromSchema(request.query, "query"),
        ];
      }
      if (request?.body) {
        normalizedOperation.requestBody = {
          ...request.body,
          content: normalizeContent(request.body.content),
        };
      }
      paths[path] ??= {};
      paths[path][method] = normalizedOperation;
    }
    return paths;
  }

  buildComponents() {
    return { schemas: this.schemas };
  }
}

const registry = new OpenAPIRegistry();

// ─── Common schemas ──────────────────────────────────────────────────────────

// Match the route's isUuidLike check without its whitespace trimming. Spell
// out both cases because OpenAPI patterns do not carry RegExp flags.
const heartbeatRunIdParamSchema = z.string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/)
  .describe("Heartbeat run UUID; malformed values return 400");

const cliAuthChallengeIdParamSchema = z.string().trim()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/)
  .describe("CLI auth challenge UUID; malformed values return 400");

const ErrorSchema = registry.register("Error", z.object({ error: z.string() }));

const responses = {
  ok: (schema: z.ZodTypeAny = z.record(z.string(), z.unknown())) => ({
    description: "Success",
    content: { "application/json": { schema } },
  }),
  noContent: { description: "No content" },
  badRequest: {
    description: "Bad request",
    content: { "application/json": { schema: ErrorSchema } },
  },
  unauthorized: {
    description: "Unauthorized",
    content: { "application/json": { schema: ErrorSchema } },
  },
  forbidden: {
    description: "Forbidden",
    content: { "application/json": { schema: ErrorSchema } },
  },
  notFound: {
    description: "Not found",
    content: { "application/json": { schema: ErrorSchema } },
  },
  conflict: {
    description: "Conflict",
    content: { "application/json": { schema: ErrorSchema } },
  },
  payloadTooLarge: {
    description: "Payload too large",
    content: { "application/json": { schema: ErrorSchema } },
  },
  unsupportedMediaType: {
    description: "Unsupported media type",
    content: { "application/json": { schema: ErrorSchema } },
  },
  unprocessable: {
    description: "Unprocessable entity",
    content: { "application/json": { schema: ErrorSchema } },
  },
  serverError: {
    description: "Internal server error",
    content: { "application/json": { schema: ErrorSchema } },
  },
  tooManyRequests: {
    description: "Too many requests",
    content: { "application/json": { schema: ErrorSchema } },
  },
};

const jsonBody = (schema: z.ZodTypeAny) => ({
  content: { "application/json": { schema } },
  required: true as const,
});

// The company import + preview routes accept the inline JSON body or the raw
// company package as a compressed zip upload. Document both content types: the
// JSON variant keeps its zod schema; the multipart variant carries the zip in a
// `package` file field plus the other import fields as a JSON `meta` field.
const importRequestBody = (schema: z.ZodTypeAny) => ({
  content: {
    "application/json": { schema },
    "multipart/form-data": {
      schema: {
        type: "object",
        properties: {
          package: {
            type: "string",
            format: "binary",
            description: "The company package as a compressed .zip.",
          },
          meta: {
            type: "string",
            description:
              "JSON-encoded import fields (include, target, collisionStrategy, and, for " +
              "the apply route, nameOverrides / selectedFiles / adapterOverrides / " +
              "pauseAutomations). A `source` here is ignored — the source is the zip.",
          },
        },
        required: ["package"],
      },
    },
    "application/zip": {
      schema: { type: "string", format: "binary" },
    },
  },
  required: true as const,
});

const r = responses;

// ─── Fork: Claude account pool error contract (spec 12) ──────────────────────
//
// The account pool, binding, device and wait routes answer coded errors as
// `{ error, code, details }`: `code` repeats `details.code`, and `details` is
// one of the shapes below. The shapes with a packages/shared type are checked
// against it, so the document cannot drift from the server.

const deviceAccountLimitDetailsSchema = z.object({
  code: z.literal("device_account_limit"),
  deviceId: z.string(),
  deviceName: z.string(),
  limit: z.number().int(),
  inUse: z.number().int(),
  accounts: z.array(z.string()),
  otherCompaniesAccounts: z.number().int(),
}) satisfies z.ZodType<DeviceAccountLimitErrorDetails>;

const aiAccountIncompatibleDetailsSchema = z.object({
  code: z.literal("ai_account_incompatible"),
  reason: z.enum(AI_ACCOUNT_INCOMPATIBLE_REASONS),
  deviceName: z.string().nullable().optional(),
  environmentName: z.string().nullable().optional(),
}) satisfies z.ZodType<AiAccountIncompatibleErrorDetails>;

const aiAccountInUseDetailsSchema = z.object({
  code: z.literal("ai_account_in_use"),
  bindings: z.array(z.object({ agentId: z.string(), agentName: z.string(), companyId: z.string(), companyName: z.string() })),
  otherCompanies: z.number().int(),
}) satisfies z.ZodType<AiAccountInUseErrorDetails>;

const aiAccountNotEligibleDetailsSchema = z.object({
  code: z.literal("ai_account_not_eligible"),
  reason: z.literal("reserved_elsewhere").optional(),
});

const resourceStillUnavailableDetailsSchema = z.object({
  code: z.literal("resource_still_unavailable"),
  resourceWait: z.record(z.string(), z.unknown()).nullable(),
  checkedAt: z.string().datetime(),
});

const checkNowRateLimitedDetailsSchema = z.object({
  code: z.literal("check_now_rate_limited"),
  retryAfterMs: z.number().int(),
});

const aiAccountRouteMovedDetailsSchema = z.object({
  code: z.literal("ai_account_route_moved"),
  replacements: z.array(z.string()),
});

/** One coded error: its code, and its `details` shape when it carries more than the code. */
type CodedErrorVariant = readonly [code: string, details?: z.ZodTypeAny];

function codedError(description: string, ...variants: [CodedErrorVariant, ...CodedErrorVariant[]]): OpenApiResponse {
  const codes = variants.map(([code]) => code);
  const details = variants.map(([code, schema]) => schema ?? z.object({ code: z.literal(code) }));
  return {
    description,
    content: {
      "application/json": {
        schema: z.object({
          error: z.string(),
          code: z.enum(codes).optional(),
          details: (details.length === 1 ? details[0]! : z.union(details)).optional(),
        }),
      },
    },
  };
}

/**
 * A coded error on an upstream route, which answers the same status with
 * codes of its own too: there `code` is any string and `details` any object.
 * The fork's codes are listed in `x-paperclip-error-codes`, and the `details`
 * each one carries in `x-paperclip-error-details`.
 */
function upstreamCodedError(description: string, ...variants: [CodedErrorVariant, ...CodedErrorVariant[]]): OpenApiResponse {
  return {
    description,
    content: {
      "application/json": {
        schema: z.object({
          error: z.string(),
          code: z.string().optional(),
          details: z.record(z.string(), z.unknown()).optional(),
        }),
      },
    },
    "x-paperclip-error-codes": variants.map(([code]) => code),
    "x-paperclip-error-details": Object.fromEntries(
      variants.flatMap(([code, schema]) => (schema ? [[code, zodToOpenApiSchema(schema)]] : [])),
    ),
  };
}

/** Refusals of the account pool's placement rules (spec 5.6) when an agent moves to another environment. */
const aiAccountPlacementResponses: Record<string, OpenApiResponse> = {
  403: upstreamCodedError(
    "Forbidden. `ai_account_binding_forbidden`: the agent uses a Claude account from the pool, and the caller is the agent itself, or neither that account's owner nor a company admin. Other refusals carry their own codes.",
    ["ai_account_binding_forbidden"],
  ),
  409: upstreamCodedError(
    "Conflict. `placement_conflict`: the agent's environment changed meanwhile. `device_account_limit`: a device of the new placement has no room for the agent's Claude account. Other conflicts carry their own codes.",
    ["placement_conflict"],
    ["device_account_limit", deviceAccountLimitDetailsSchema],
  ),
  422: upstreamCodedError(
    "Unprocessable. `ai_account_incompatible`: a device of the new placement is unknown, or does not accept the agent's Claude account. Other refusals carry their own codes.",
    ["ai_account_incompatible", aiAccountIncompatibleDetailsSchema],
  ),
};

/** A new or changed AI connection binding that the account pool retires (spec 4.1, 15.5). */
const retiredAiConnectionBindingResponses: Record<string, OpenApiResponse> = {
  422: upstreamCodedError(
    "Unprocessable. `ai_connection_company_pool_retired`: a new or changed company pool binding. `ai_connection_router_unsupported`: a connection router for a Claude agent. Other refusals carry their own codes.",
    ["ai_connection_company_pool_retired"],
    ["ai_connection_router_unsupported"],
  ),
};

/** An agent save: both of the above. */
const agentSaveAiAccountPoolResponses: Record<string, OpenApiResponse> = {
  ...aiAccountPlacementResponses,
  422: upstreamCodedError(
    "Unprocessable. `ai_account_incompatible`: a device of the new placement is unknown, or does not accept the agent's Claude account. `ai_connection_company_pool_retired` and `ai_connection_router_unsupported`: a retired AI connection binding. Other refusals carry their own codes.",
    ["ai_account_incompatible", aiAccountIncompatibleDetailsSchema],
    ["ai_connection_company_pool_retired"],
    ["ai_connection_router_unsupported"],
  ),
};

/** "Check now" on a task that waits for a device, a Claude account or an account slot (spec 7.5). */
const resourceWaitCheckNowResponses: Record<string, OpenApiResponse> = {
  409: codedError(
    "Conflict. `resource_still_unavailable`: the forced check found the resource still unavailable; `details.resourceWait` is the fresh wait.",
    ["resource_still_unavailable", resourceStillUnavailableDetailsSchema],
  ),
  429: codedError(
    "Too many requests. `check_now_rate_limited`: once a minute; `details.retryAfterMs` says when the next check may run.",
    ["check_now_rate_limited", checkNowRateLimitedDetailsSchema],
  ),
};

const externalObjectSummariesBodySchema = z
  .object({
    issueIds: z.array(z.string().guid()).max(1000),
  })
  .strict();

const refreshExternalObjectsBodySchema = z
  .object({
    objectIds: z.array(z.string().guid()).max(50).optional(),
  })
  .strict();

// Chat-channel response contracts live here until the shared package exposes
// response validators. Request bodies and enum vocabularies deliberately reuse
// the shared validators used by the handlers, so the public API cannot drift
// from provider, lifecycle, or mutation inputs.
const chatAdapterCapabilitiesResponseSchema = z
  .object({
    threads: z.boolean(),
    directMessages: z.boolean(),
    nativeStreaming: z.boolean(),
    messageEdits: z.boolean(),
    messageDeletes: z.boolean(),
    reactions: z.boolean(),
    files: z.boolean(),
    cards: z.boolean(),
    actions: z.boolean(),
    modals: z.boolean(),
    slashCommands: z.boolean(),
    ephemeralMessages: z.boolean(),
    proactiveDirectMessages: z.boolean(),
  })
  .strict();

const chatEndpointSetupResponseSchema = z
  .object({
    step: z.enum(["choose_agent", "provider_setup", "test", "complete"]),
    slackSetupMethod: z.enum(["managed", "automatic", "manual", "existing"]).optional(),
    slackRegistration: slackRegistrationStateSchema.optional(),
    slackManagerError: z.string().optional(),
    slackAvatar: slackAvatarStateSchema.optional(),
    slackAccount: slackAccountStateSchema.optional(),
    slackOAuthCallbackUri: z.string().nullable().optional(),
    slackApp: slackAppConfigurationSchema.optional(),
    testStartedAt: z.string().datetime().nullable().optional(),
    authorizationUrl: z.string().nullable().optional(),
    providerUrl: z.string().nullable().optional(),
    command: z.string().nullable().optional(),
    webhookUrl: z.string().nullable().optional(),
    messagingEndpoint: z.string().nullable().optional(),
    webhookVerifiedAt: z.string().datetime().nullable().optional(),
    webhookSecretConfigured: z.boolean().optional(),
    callbackSurfaces: z
      .object({
        events: z.object({
          status: z.enum(["current", "stale", "unverified"]),
          observedAt: z.string().datetime().nullable().optional(),
        }),
        interactivity: z.object({
          status: z.enum(["current", "stale", "unverified"]),
          observedAt: z.string().datetime().nullable().optional(),
        }),
        slashCommands: z.object({
          status: z.enum(["current", "stale", "unverified"]),
          observedAt: z.string().datetime().nullable().optional(),
        }),
      })
      .strict()
      .optional(),
    callbacksNeedUpdate: z.boolean().optional(),
  })
  .strict();

const chatEndpointSetupSecretResponseSchema = z
  .object({ webhookSecret: z.string().length(64) })
  .strict();

const chatEndpointResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    connectionId: z.string().uuid(),
    publicationMode: z.enum(["automatic", "explicit"]),
    externalExecutionPolicy: z.enum(["restricted", "agent"]),
    provider: chatProviderSchema,
    publicId: z.string(),
    status: chatEndpointStatusSchema,
    deploymentMode: z.enum(["direct", "relay"]),
    assignedAgentId: z.string().uuid(),
    assignedAgentName: z.string().nullable(),
    sponsorUserId: z.string().nullable(),
    providerAccountId: z.string().nullable(),
    providerAccountLabel: z.string().nullable(),
    botExternalId: z.string().nullable(),
    photonAllocation: z.enum(["dedicated", "shared"]).optional(),
    botUsername: z.string().nullable(),
    botLabel: z.string().nullable(),
    botAvatarUrl: z.string().nullable(),
    allowDirectMessages: z.boolean(),
    allowGroupChats: z.boolean(),
    allowUnlinkedPeople: z.boolean(),
    replyMode: z.literal("subscribed"),
    capabilities: chatAdapterCapabilitiesResponseSchema,
    setup: chatEndpointSetupResponseSchema,
    healthMessage: z.string().nullable(),
    lastError: z.string().nullable(),
    lastActivityAt: z.string().datetime().nullable(),
    lastPublicationAt: z.string().datetime().nullable(),
    activatedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const chatEndpointResourceResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    endpointId: z.string().uuid(),
    type: z.string(),
    providerResourceId: z.string(),
    parentProviderResourceId: z.string().nullable(),
    label: z.string(),
    detail: z.string().nullable(),
    providerUrl: z.string().nullable(),
    availability: chatResourceAvailabilitySchema,
    enabled: z.boolean(),
    metadata: z.record(z.string(), z.unknown()),
    participants: z.array(z.string()).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const chatPrincipalLinkResponseSchema = z
  .object({
    id: z.string().uuid(),
    principalId: z.string().uuid(),
    externalLabel: z.string(),
    externalDetail: z.string(),
    paperclipUserId: z.string().nullable(),
    paperclipUserLabel: z.string().nullable(),
    paperclipUserImage: z.string().nullable(),
    status: chatIdentityLinkStatusSchema,
  })
  .strict();

const chatIdentityLinkIntentResponseSchema = z
  .object({
    confirmationUrl: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

const chatIdentityLinkPreviewResponseSchema = z
  .object({
    selfService: z.boolean().optional(),
    canConfirm: z.boolean().optional(),
    endpointId: z.string().uuid(),
    companyId: z.string().uuid(),
    companyName: z.string(),
    companyPrefix: z.string(),
    provider: chatProviderSchema,
    providerAccountLabel: z.string().nullable(),
    botLabel: z.string().nullable(),
    externalLabel: z.string(),
    externalDetail: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

const chatIdentityLinkConfirmationResponseSchema = z
  .object({
    ok: z.literal(true),
    endpointId: z.string().uuid(),
  })
  .strict();

const chatConversationResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    endpointId: z.string().uuid(),
    resourceId: z.string().uuid().nullable(),
    issueId: z.string().uuid(),
    issueIdentifier: z.string().nullable(),
    issueTitle: z.string().nullable(),
    externalConversationId: z.string(),
    externalThreadId: z.string(),
    sessionGeneration: z.number().int().positive(),
    externalLabel: z.string(),
    externalUrl: z.string().nullable(),
    isDirectMessage: z.boolean(),
    state: z.enum([
      "active",
      "waiting",
      "completed",
      "unavailable",
      "endpoint_removed",
    ]),
    lastPublicationStatus: chatPublicationStateSchema.nullable(),
    lastActivityAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const chatFileTransferResponseSchema = z
  .object({
    provider: z.literal("microsoft-teams"),
    phase: z.enum(CHAT_FILE_TRANSFER_PHASES),
    filename: z.string().min(1).max(255),
    expiresAt: z.string().datetime().nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

const chatActivityResponseSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(["delivery", "publication", "action", "health", "repair"]),
    actionType: z
      .enum([
        "slash_task_start",
        "provider_effect",
        "github_webhook_ingress",
        "slack_session_sync",
        "slack_session_stop",
      ])
      .optional(),
    status: z.union([
      chatDeliveryStateSchema,
      chatPublicationStateSchema,
      z.string(),
    ]),
    summary: z.string(),
    detail: z.string().nullable(),
    createdAt: z.string().datetime(),
    replayable: z.boolean(),
    resolutionActions: z.array(
      z.enum(["mark_delivered", "retry_anyway", "cancel"]),
    ),
    fileTransfer: chatFileTransferResponseSchema.optional(),
  })
  .strict();

const safeExternalChatCardResponseSchema = z
  .object({
    schema: z.literal("paperclip.chat.card.v1"),
    kind: z.enum(["status", "question", "confirmation"]),
    title: z.string(),
    body: z.string().optional(),
    actions: z
      .array(
        z.union([
          z
            .object({
              type: z.literal("callback"),
              actionId: z.string(),
              label: z.string(),
              style: z.enum(["default", "primary", "danger"]).optional(),
            })
            .strict(),
          z
            .object({
              type: z.literal("link"),
              label: z.string(),
              url: z.string().url(),
            })
            .strict(),
        ]),
      )
      .optional(),
  })
  .strict();

const safeChatPublicationPayloadResponseSchema = z
  .object({
    text: z.string(),
    attachmentIds: z.array(z.string().uuid()).optional(),
    interactionId: z.string().uuid().optional(),
    card: safeExternalChatCardResponseSchema.optional(),
    progressState: z
      .enum([
        "queued",
        "working",
        "waiting_for_input",
        "approval_needed",
        "completed",
        "failed",
      ])
      .optional(),
  })
  .strict();

const chatPublicationResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    endpointId: z.string().uuid(),
    conversationId: z.string().uuid(),
    issueId: z.string().uuid(),
    commentId: z.string().uuid().nullable(),
    idempotencyKey: z.string(),
    payload: safeChatPublicationPayloadResponseSchema,
    state: chatPublicationStateSchema,
    fileTransfer: chatFileTransferResponseSchema.optional(),
    providerMessageId: z.string().nullable(),
    providerUrl: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
    redactedError: z.string().nullable(),
    nextAttemptAt: z.string().datetime().nullable(),
    publishedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const externalChannelBindingResponseSchema = z
  .object({
    endpointId: z.string().uuid(),
    provider: chatProviderSchema,
    botLabel: z.string().nullable(),
    externalLabel: z.string(),
    externalUrl: z.string().nullable(),
    conversationId: z.string().uuid(),
    publicationState: chatPublicationStateSchema.nullable(),
    assignedAgentLocked: z.literal(true),
  })
  .strict();

// The route enforces the shared strict request schema. The route spine
// injects the adapter type from the path, so the client body never carries
// it; derive the documented body from the shared schema and omit that field,
// so the documented body cannot drift from the route again.
const startAdapterLoginSessionSchema =
  startAdapterAuthSessionRequestSchema.omit({
    adapterType: true,
  });

const environmentCustomImageCompanyQuerySchema = z
  .object({
    companyId: z.string().optional(),
  })
  .strict();

const disableEnvironmentCustomImageTemplateQuerySchema =
  environmentCustomImageCompanyQuerySchema.extend({
    deleteProviderTemplate: z.enum(["true", "false"]).optional(),
  });

const environmentCustomImageOverviewSchema = z
  .object({
    activeTemplate: environmentCustomImageTemplateSchema.nullable(),
    activeSession: environmentCustomImageSetupSessionSchema.nullable(),
    latestSession: environmentCustomImageSetupSessionSchema.nullable(),
  })
  .strict();

const environmentCustomImageSetupSessionResultSchema = z
  .object({
    session: environmentCustomImageSetupSessionSchema,
    connectionPayload: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

const environmentCustomImageSetupSessionFinishResultSchema =
  environmentCustomImageSetupSessionResultSchema.extend({
    template: environmentCustomImageTemplateSchema,
  });

const environmentCustomImageTemplateRollbackResultSchema = z
  .object({
    activeTemplate: environmentCustomImageTemplateSchema,
    supersededTemplate: environmentCustomImageTemplateSchema,
  })
  .strict();

const environmentCustomImageTemplateRelinkResultSchema = z
  .object({
    template: environmentCustomImageTemplateSchema,
    classification: z.enum(["knob_only", "boot_source_drift", "unclassified"]),
  })
  .strict();

const workTimelineQuerySchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
    userId: z.string().optional(),
    goalId: z.string().guid().optional(),
    projectId: z.string().guid().optional(),
    issueId: z.string().guid().optional(),
    limit: z.string().optional(),
    offset: z.string().optional(),
  })
  .strict();

const workTimelineResponseSchema = z
  .object({
    actors: z.array(
      z
        .object({
          id: z.string(),
          type: z.enum(["agent", "user", "system", "plugin"]),
          name: z.string(),
          avatar: z.string().nullable().optional(),
        })
        .strict(),
    ),
    spans: z.array(
      z
        .object({
          actorId: z.string(),
          laneHint: z.string().nullable(),
          runId: z.string(),
          issueId: z.string(),
          issueIdentifier: z.string().nullable(),
          start: z.string(),
          end: z.string().nullable(),
          status: z.string(),
          retryOfRunId: z.string().nullable().optional(),
          continuationAttempt: z.number().optional(),
          invocationSource: z.string().nullable().optional(),
        })
        .strict(),
    ),
    events: z.array(
      z
        .object({
          actorId: z.string(),
          kind: z.enum([
            "created",
            "commented",
            "approved",
            "delegated",
            "assigned",
          ]),
          issueId: z.string(),
          at: z.string(),
        })
        .strict(),
    ),
    edges: z.array(
      z
        .object({
          fromActorId: z.string(),
          toActorId: z.string(),
          issueId: z.string(),
          at: z.string(),
          kind: z.enum(["delegation", "assignment", "mention"]),
        })
        .strict(),
    ),
    pagination: z
      .object({
        limit: z.number().int().positive(),
        offset: z.number().int().nonnegative(),
        totalIssues: z.number().int().nonnegative(),
        hasMore: z.boolean(),
      })
      .strict(),
    window: z
      .object({
        from: z.string(),
        to: z.string(),
        capped: z.boolean(),
      })
      .strict(),
  })
  .strict();

function paramsSchemaFromPath(
  routePath: string,
): z.ZodObject<z.ZodRawShape> | undefined {
  const names = [...routePath.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(
    (match) => match[1],
  );
  if (names.length === 0) return undefined;
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const name of names) {
    shape[name] = z.string();
  }
  return z.object(shape);
}

function registerCurrentRoute(input: {
  method: string;
  path: string;
  tags: string[];
  summary: string;
  query?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
  responses?: Record<string, OpenApiResponse>;
}) {
  const params = paramsSchemaFromPath(input.path);
  const request =
    params || input.query || input.body
      ? {
          ...(params ? { params } : {}),
          ...(input.query ? { query: input.query } : {}),
          ...(input.body ? { body: jsonBody(input.body) } : {}),
        }
      : undefined;
  registry.registerPath({
    method: input.method,
    path: input.path,
    tags: input.tags,
    summary: input.summary,
    ...(request ? { request } : {}),
    responses: input.responses ?? {
      200: r.ok(),
      400: r.badRequest,
      401: r.unauthorized,
      404: r.notFound,
    },
  });
}

type OpenApiAuthLevel =
  | "public"
  | "agent_run"
  | "agent_heartbeat"
  | "runtime_tools"
  | "authenticated"
  | "board"
  | "instance_admin"
  | "device_signature"; // Fork (finance): signed device routes (doc/business-finance.md §9.4, §12.2).

const BOARD_SESSION_AUTH_SCHEME = "BoardSessionAuth";
const BOARD_API_KEY_AUTH_SCHEME = "BoardApiKeyAuth";
const AGENT_BEARER_AUTH_SCHEME = "AgentBearerAuth";
const AGENT_RUN_AUTH_SCHEME = "AgentRunAuth";
const RUNTIME_TOOLS_BEARER_AUTH_SCHEME = "RuntimeToolsBearerAuth";
const BUSINESS_FINANCE_DEVICE_SIGNATURE_SCHEME = "BusinessFinanceDeviceSignature"; // Fork (finance): §9.4.

function securityRequirement(name: string): Record<string, string[]> {
  return { [name]: [] };
}

const BOARD_SECURITY: Array<Record<string, string[]>> = [
  securityRequirement(BOARD_SESSION_AUTH_SCHEME),
  securityRequirement(BOARD_API_KEY_AUTH_SCHEME),
];

const AUTHENTICATED_SECURITY: Array<Record<string, string[]>> = [
  ...BOARD_SECURITY,
  securityRequirement(AGENT_BEARER_AUTH_SCHEME),
];

const RUNTIME_TOOLS_SECURITY: Array<Record<string, string[]>> = [
  securityRequirement(RUNTIME_TOOLS_BEARER_AUTH_SCHEME),
];

const RUNTIME_TOOLS_OPERATIONS = new Set([
  "POST /runtime-tools/github/credentials",
  "GET /mcp/runtime-tools",
  "POST /mcp/runtime-tools",
  "POST /runtime-tools/connections/search",
  "POST /runtime-tools/connections/request",
]);

const PUBLIC_OPERATIONS = new Set([
  "GET /api/agent-avatars/{version}/{palette}/{file}",
  "GET /api/health",
  "GET /api/liveness",
  "HEAD /api/liveness",
  "GET /api/openapi.json",
  "GET /api/board-claim/{token}",
  "POST /api/cli-auth/challenges",
  "GET /api/cli-auth/challenges/{id}",
  "POST /api/cli-auth/challenges/{id}/cancel",
  "GET /api/invites/{token}",
  "GET /api/invites/{token}/logo",
  "GET /api/invites/{token}/onboarding",
  "GET /api/invites/{token}/onboarding.txt",
  "GET /api/invites/{token}/skills/index",
  "GET /api/invites/{token}/skills/{skillName}",
  "GET /api/invites/{token}/test-resolution",
  "POST /api/invites/{token}/accept",
  "POST /api/join-requests/{requestId}/claim-api-key",
  "GET /mcp/gateways/{gatewayPublicId}",
  "POST /mcp/gateways/{gatewayPublicId}",
  "GET /api/tool-gateway/gateways/{gatewayId}/mcp",
  "POST /api/tool-gateway/gateways/{gatewayId}/mcp",
  // Fork: retired account routes; every caller gets the same 410.
  "POST /api/instance/ai-hosts/{hostId}/accounts",
  "PUT /api/instance/ai-accounts/{accountId}/projects",
  // Fork: owner-issued password reset links; the token is the credential.
  "GET /api/password-reset/{token}",
  "POST /api/password-reset/{token}",
  // Fork (finance): the signed device routes; the device signature is the credential (doc/business-finance.md §9.4).
  "POST /api/companies/{companyId}/business-finance/device/check",
  "POST /api/companies/{companyId}/business-finance/device/ingest",
  "POST /api/companies/{companyId}/business-finance/device/rotate",
  "GET /api/companies/{companyId}/business-finance/device/status",
]);

const BOARD_ONLY_PREFIXES = [
  "/api/companies/{companyId}/accounting/",
  "/api/announcements/",
  "/api/auth/",
  "/api/admin/",
  "/api/plugins",
  "/api/instance/",
];

const browserUseOperations = [
  ["get", "/api/issues/{issueId}/browsers", "List authorized task browsers", undefined],
  ["get", "/api/issues/{issueId}/browsers/{browserId}/viewer", "Get a private live browser viewer", undefined],
  ["post", "/api/issues/{issueId}/browsers/{browserId}/presence", "Renew visible browser presence", undefined],
  ["post", "/api/issues/{issueId}/browsers/{browserId}/control", "Control a task browser", browserUseControlSchema],
  ["post", "/api/issues/{issueId}/browsers/{browserId}/viewport", "Set the browser viewport", browserUseViewportSchema],
  ["post", "/api/issues/{issueId}/browsers/{browserId}/viewport/release", "Release viewport ownership", browserUseViewerSchema],
  ["get", "/api/companies/{companyId}/browser-use-cloud/grants/{grantId}/profiles", "List available browser profiles", undefined],
  ["get", "/api/companies/{companyId}/browser-use-cloud/grants/{grantId}/settings", "Read browser credential settings", undefined],
  ["put", "/api/companies/{companyId}/browser-use-cloud/grants/{grantId}/settings", "Update browser credential settings", browserUseSettingsSchema],
] as const;

const BOARD_ONLY_OPERATIONS = new Set([
  "POST /api/issues/{id}/interactions/{interactionId}/dismiss",
  "POST /api/issues/{id}/retry",
  "GET /api/companies/{companyId}/prompt-injection-prevention",
  "PUT /api/companies/{companyId}/prompt-injection-prevention",
  "GET /api/companies/{companyId}/prompt-injection-prevention/models",
  "POST /api/companies/{companyId}/prompt-injection-prevention/test",
  "GET /api/companies/{companyId}/fast-response",
  "PUT /api/companies/{companyId}/fast-response",
  "GET /api/companies/{companyId}/fast-response/models",
  "GET /api/companies/{companyId}/fast-response/availability",
  "POST /api/companies/{companyId}/fast-response/test",
  "GET /api/companies/{companyId}/decision-model",
  "PUT /api/companies/{companyId}/decision-model",
  "POST /api/companies/{companyId}/decision-model/test",
  "GET /api/companies/{companyId}/observability",
  "PUT /api/companies/{companyId}/observability",
  "DELETE /api/companies/{companyId}/observability",
  "POST /api/companies/{companyId}/observability/test",
  ...browserUseOperations.map(([method, path]) => `${method.toUpperCase()} ${path}`),
  "GET /api/companies/{companyId}/ai-connections",
  "POST /api/companies/{companyId}/ai-connections",
  "POST /api/companies/{companyId}/ai-connections/local",
  "POST /api/companies/{companyId}/ai-connections/local/attempts",
  "POST /api/companies/{companyId}/ai-connections/local/check",
  "POST /api/companies/{companyId}/ai-connections/local/attempts/{sessionId}/code",
  "DELETE /api/companies/{companyId}/ai-connections/local/attempts/{sessionId}",
  "PUT /api/companies/{companyId}/ai-connections/default",
  "GET /api/companies/{companyId}/ai-connections/{connectionId}/active-runs",
  "GET /api/companies/{companyId}/ai-connections/{connectionId}/usage",
  "GET /api/companies/{companyId}/ai-connections/login/{sessionId}",
  "GET /api/companies/{companyId}/ai-connection-pools",
  "POST /api/companies/{companyId}/ai-connection-pools",
  "DELETE /api/companies/{companyId}/ai-connection-pools/{poolId}",
  "GET /api/companies/{companyId}/ai-connection-pools/{poolId}/inspection",
  "GET /api/companies/{companyId}/ai-connections/pool",
  "PUT /api/companies/{companyId}/ai-connections/pool",
  "POST /api/companies/{companyId}/ai-connections/pool/{connectionId}/clear-limit",
  // Fork: the Claude account pool and execution devices. Agents read only their own binding.
  "GET /api/me/ai-accounts",
  "POST /api/me/ai-accounts",
  "PATCH /api/me/ai-accounts/{accountId}",
  "PUT /api/me/ai-accounts/{accountId}/credential",
  "POST /api/me/ai-accounts/{accountId}/clear-limit",
  "DELETE /api/me/ai-accounts/{accountId}",
  "GET /api/companies/{companyId}/ai-accounts",
  "GET /api/companies/{companyId}/ai-account-bindings",
  "GET /api/companies/{companyId}/ai-account-order",
  "PUT /api/companies/{companyId}/ai-account-order",
  "PUT /api/agents/{agentId}/ai-account",
  "DELETE /api/agents/{agentId}/ai-account",
  "POST /api/agents/{agentId}/ai-account/review",
  "GET /api/agents/{agentId}/codex-fallback",
  "PUT /api/agents/{agentId}/codex-fallback",
  "GET /api/companies/{companyId}/devices",
  "GET /api/companies/{companyId}/devices/{deviceId}",
  "POST /api/companies/{companyId}/devices/{deviceId}/check-now",
  "GET /api/companies/{companyId}/execution-wait-settings",
  "PUT /api/companies/{companyId}/execution-wait-settings",
  // Fork: rooms, the Decision Center, release labels and store texts, agent permissions and
  // password reset links (doc/departments.md). People manage these; agents get 403.
  "POST /api/companies/{companyId}/departments",
  "POST /api/companies/{companyId}/departments/setup",
  "GET /api/companies/{companyId}/departments/setup-preview",
  "GET /api/companies/{companyId}/departments/settings",
  "PUT /api/companies/{companyId}/departments/order",
  "PATCH /api/departments/{id}",
  "PUT /api/departments/{id}/members",
  "PUT /api/departments/{id}/agents",
  "PUT /api/departments/{id}/projects",
  "PUT /api/departments/{id}/agents/{agentId}/manager",
  "PUT /api/departments/{id}/categories",
  "GET /api/departments/{id}/archive-blockers",
  "POST /api/departments/{id}/archive",
  "PUT /api/companies/{companyId}/decision-category-routes",
  "POST /api/departments/{id}/standing-rules",
  "PATCH /api/department-standing-rules/{id}",
  "GET /api/companies/{companyId}/decision-center",
  // Fork (Kararlarım): one person's decisions across their companies.
  "GET /api/me/decisions/counts",
  "GET /api/me/decisions",
  // Fork (finance): owner-only Finans routes (doc/business-finance.md §5.2, §12.2); agents get 403.
  "GET /api/companies/{companyId}/business-finance/settings",
  "PUT /api/companies/{companyId}/business-finance/settings",
  "POST /api/companies/{companyId}/business-finance/enable",
  "POST /api/companies/{companyId}/business-finance/disable",
  "GET /api/companies/{companyId}/business-finance/sources",
  "POST /api/companies/{companyId}/business-finance/sources",
  "PATCH /api/companies/{companyId}/business-finance/sources/{sourceId}",
  // Fork (finance): key entry and device setup (§6.2.5, §6.2.6); the setup report stays open to the setup run.
  "GET /api/companies/{companyId}/business-finance/sources/{sourceId}/secret-options",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/connect",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/test",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/activate",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/pull-now",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/disconnect",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/archive",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/resend",
  "GET /api/companies/{companyId}/business-finance/sources/{sourceId}/device-candidates",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/device-setup",
  "GET /api/companies/{companyId}/business-finance/sources/{sourceId}/setup",
  "POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/provider-done",
  "POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/recheck",
  "POST /api/companies/{companyId}/business-finance/device-setups/{setupId}/cancel",
  // Fork (finance) AdMob (§8.10.2): Finance's own Google sign-in, owner only; the callback is the owner's browser
  // coming back from Google with its session (no agent path).
  "GET /api/companies/{companyId}/business-finance/sources/{sourceId}/oauth/google",
  "POST /api/companies/{companyId}/business-finance/sources/{sourceId}/oauth/google/start",
  "GET /api/business-finance/oauth/google/callback",
  // Fork (finance): phase 1b owner routes (§5.2, §12.2). GET /areas, GET /budgets, the drafts, the month copy, the
  // three card routes and GET /decision-links stay `authenticated`; each route applies its own role checks.
  "POST /api/companies/{companyId}/business-finance/areas",
  "PATCH /api/companies/{companyId}/business-finance/areas/{areaId}",
  "POST /api/companies/{companyId}/business-finance/areas/{areaId}/archive",
  "DELETE /api/companies/{companyId}/business-finance/areas/{areaId}",
  "POST /api/companies/{companyId}/business-finance/areas/apply-template",
  "GET /api/companies/{companyId}/business-finance/entries",
  "GET /api/companies/{companyId}/business-finance/entries/{entryId}",
  "POST /api/companies/{companyId}/business-finance/entries",
  "POST /api/companies/{companyId}/business-finance/entries/{entryId}/void",
  "GET /api/companies/{companyId}/business-finance/fx-rates",
  "PUT /api/companies/{companyId}/business-finance/fx-rates",
  "PUT /api/companies/{companyId}/business-finance/budgets/areas/{areaId}/months/{month}",
  "GET /api/companies/{companyId}/business-finance/summary",
  "GET /api/me/business-finance/summary",
  // Fork (finance): phase 2 (§6.4) adds one owner-only route, the direct approval of a Paperclip campaign's own budget
  // (phase-2 integration). The returns reads, the stop cards and GET money are open to authorized agents; GET/PATCH
  // /campaigns and PUT money-settings are for owners and marketing deciders and stay `authenticated` like POST
  // /budget-requests (agents get 403 at run time).
  "PUT /api/companies/{companyId}/business-finance/budgets/campaigns/{roadmapItemId}",
  // Fork (finance): phase 3 (§6.5): the month close and the cash view are owner-only. GET /returns/long-term stays
  // `authenticated`: owners, marketing deciders and authorized agents read it, and the route refuses everyone else.
  "GET /api/companies/{companyId}/business-finance/month-closes/{month}",
  "POST /api/companies/{companyId}/business-finance/month-closes/{month}/close",
  "POST /api/companies/{companyId}/business-finance/month-closes/{month}/reopen",
  "POST /api/companies/{companyId}/business-finance/month-closes/{month}/reminders/{recurringKey}/dismiss",
  "GET /api/companies/{companyId}/business-finance/cash",
  "PUT /api/companies/{companyId}/business-finance/cash/balance",
  "POST /api/companies/{companyId}/release-labels/sync",
  "DELETE /api/roadmap-items/{id}/release-notes/store/{locale}",
  "POST /api/roadmap-items/{id}/release-notes/store/{locale}/approve",
  "GET /api/integrations/catalog",
  "GET /api/companies/{companyId}/integrations/catalog",
  "GET /api/agents/{agentId}/integrations",
  "GET /api/agents/{agentId}/integrations/brief",
  // Fork (agent knowledge, 2026-12-03): people's routes for an agent's knowledge; agents use /api/agents/me/knowledge.
  "GET /api/agents/{agentId}/knowledge",
  "POST /api/agents/{agentId}/knowledge",
  "PATCH /api/agent-knowledge/{id}",
  // Fork (finance campaign chat, 2026-12-03): the campaign panel's conversation with the campaign agent.
  "GET /api/companies/{companyId}/business-finance/campaigns/{campaignId}/chat",
  "POST /api/companies/{companyId}/business-finance/campaigns/{campaignId}/chat",
  "GET /api/agents/{agentId}/integrations/events",
  "GET /api/companies/{companyId}/agent-integrations",
  "POST /api/agents/{agentId}/integrations/{key}",
  "POST /api/agent-integrations/{id}/test",
  "POST /api/agent-integrations/{id}/rotate",
  "DELETE /api/agent-integrations/{id}",
  "GET /api/companies/{companyId}/integration-definitions",
  "POST /api/companies/{companyId}/integration-definitions",
  "PATCH /api/integration-definitions/{id}",
  "POST /api/integration-definitions/{id}/archive",
  "GET /api/companies/{companyId}/password-reset-access",
  "POST /api/companies/{companyId}/members/{memberId}/password-reset-links",
  // Fork (design revisions): product roles (owners and admins) and opening a build task by hand.
  "PUT /api/projects/{id}/design-roles",
  "POST /api/creative-items/{id}/build-task",

  "GET /api/companies/{companyId}/project-repositories",
  "PUT /api/projects/{id}/repositories",
  "DELETE /api/issues/{id}/documents/{key}",
  "GET /api/companies/{companyId}/decisions",
  "GET /api/cloud/stacks",
  "GET /api/companies",
  "POST /api/companies",
  "GET /api/companies/stats",
  "GET /api/companies/issues",
  "GET /api/companies/import/jobs/{jobId}",
  "POST /api/board-claim/{token}/claim",
  "GET /api/cli-auth/me",
  "POST /api/companies/{companyId}/invites",
  "GET /api/companies/{companyId}/invites",
  "POST /api/companies/{companyId}/openclaw/invite-prompt",
  "GET /api/companies/{companyId}/join-requests",
  "POST /api/companies/{companyId}/join-requests/{requestId}/approve",
  "POST /api/companies/{companyId}/join-requests/{requestId}/reject",
  "GET /api/companies/{companyId}/members",
  "PATCH /api/companies/{companyId}/members/{memberId}",
  "PATCH /api/companies/{companyId}/members/{memberId}/role-and-grants",
  "POST /api/companies/{companyId}/members/{memberId}/archive",
  "PATCH /api/companies/{companyId}/members/{memberId}/permissions",
  "GET /api/companies/{companyId}/user-directory",
  "GET /api/companies/{companyId}/managed-agent-profiles",
  "POST /api/companies/{companyId}/managed-agent-profiles",
  "GET /api/companies/{companyId}/remote-agent-profiles",
  "POST /api/companies/{companyId}/remote-agent-profiles",
  "POST /api/execution-workspaces/{id}/reconcile-branch",
  "POST /api/execution-workspaces/{id}/login-handoff",
  "GET /api/board-api-keys",
  "POST /api/board-api-keys",
  "DELETE /api/board-api-keys/{keyId}",
  "POST /api/bootstrap/claim",
  "GET /api/companies/{companyId}/resource-memberships/me",
  "GET /api/companies/{companyId}/primary-agent/me",
  "PUT /api/companies/{companyId}/primary-agent/me",
  "PUT /api/companies/{companyId}/resource-memberships/me/agents/{agentId}",
  "PUT /api/companies/{companyId}/resource-memberships/me/documents/{documentId}",
  "PUT /api/companies/{companyId}/resource-memberships/me/projects/{projectId}",
  "POST /api/projects/{id}/access-members",
  "DELETE /api/projects/{id}/access-members/{memberId}",
  "GET /api/companies/{companyId}/secret-provider-configs",
  "POST /api/companies/{companyId}/secret-provider-configs",
  "GET /api/companies/{companyId}/secret-providers/health",
  "POST /api/companies/{companyId}/secret-provider-configs/discovery/preview",
  "GET /api/secret-provider-configs/{id}",
  "PATCH /api/secret-provider-configs/{id}",
  "DELETE /api/secret-provider-configs/{id}",
  "POST /api/secret-provider-configs/{id}/default",
  "POST /api/secret-provider-configs/{id}/health",
  "GET /api/companies/{companyId}/user-secret-definitions",
  "POST /api/companies/{companyId}/user-secret-definitions",
  "PATCH /api/companies/{companyId}/user-secret-definitions/{definitionId}",
  "DELETE /api/companies/{companyId}/user-secret-definitions/{definitionId}",
  "GET /api/companies/{companyId}/user-secret-definitions/{definitionId}/coverage",
  "GET /api/companies/{companyId}/me/user-secrets",
  "POST /api/companies/{companyId}/me/user-secrets",
  "PATCH /api/companies/{companyId}/me/user-secrets/{secretId}",
  "POST /api/companies/{companyId}/me/user-secrets/{secretId}/rotate",
  "DELETE /api/companies/{companyId}/me/user-secrets/{secretId}",
  "POST /api/companies/{companyId}/secrets/remote-import",
  "POST /api/companies/{companyId}/secrets/remote-import/preview",
  "GET /api/secrets/{id}/usage",
  "GET /api/secrets/{id}/access-events",
  "POST /api/health/dev-server/restart",
  "POST /api/issues/{issueId}/file-resources/availability",
  "GET /api/issues/{issueId}/file-resources/content",
  "GET /api/issues/{issueId}/file-resources/list",
  "GET /api/issues/{issueId}/file-resources/resolve",
  "POST /api/issues/{id}/interactions/{interactionId}/accept",
  "POST /api/issues/{id}/interactions/{interactionId}/reject",
  "POST /api/issues/{id}/interactions/{interactionId}/respond",
  "POST /api/issues/{id}/interactions/{interactionId}/skip",
  "POST /api/issues/{id}/interactions/{interactionId}/withdraw",
  "GET /api/companies/{companyId}/tools/gallery",
  "GET /api/companies/{companyId}/tools/apps/{galleryKey}/preflight",
  "POST /api/companies/{companyId}/tools/apps/connect",
  "POST /api/companies/{companyId}/tools/apps/{connectionId}/finalize-oauth-access",
  "POST /api/companies/{companyId}/tools/apps/{connectionId}/finish",
  "GET /api/companies/{companyId}/tools/apps/attention",
  "GET /api/companies/{companyId}/tools/action-requests",
  "GET /api/companies/{companyId}/tools/examples",
  "POST /api/companies/{companyId}/tools/examples/{id}/install",
  "POST /api/companies/{companyId}/tools/examples/{id}/smoke",
  "GET /api/companies/{companyId}/tools/applications",
  "POST /api/companies/{companyId}/tools/applications",
  "PATCH /api/tool-applications/{applicationId}",
  "DELETE /api/tool-applications/{applicationId}",
  "GET /api/companies/{companyId}/tools/connections",
  "POST /api/companies/{companyId}/tools/connections",
  "POST /api/companies/{companyId}/tools/connections/{connectionId}/start-authorization",
  "GET /api/tool-connections/{connectionId}",
  "GET /api/tool-connections/{connectionId}/grants",
  "POST /api/tool-connections/{connectionId}/grants/installations",
  "POST /api/tool-connections/{connectionId}/grants/{grantId}/delegations",
  "DELETE /api/tool-connections/{connectionId}/grants/{grantId}/delegations/{delegationId}",
  "DELETE /api/tool-connections/{connectionId}/grants/{grantId}",
  "GET /api/tool-connections/{connectionId}/usage",
  "PATCH /api/tool-connections/{connectionId}",
  "DELETE /api/tool-connections/{connectionId}",
  "POST /api/tool-connections/{connectionId}/health-check",
  "POST /api/tool-connections/{connectionId}/reconnect",
  "POST /api/tool-connections/{connectionId}/railway/ssh",
  "POST /api/tool-connections/{connectionId}/catalog/refresh",
  "GET /api/tool-connections/{connectionId}/catalog",
  "GET /api/tool-connections/{connectionId}/aggregator/apps",
  "POST /api/tool-connections/{connectionId}/aggregator/apps/sync",
  "POST /api/tool-connections/{connectionId}/aggregator/apps/refresh",
  "PUT /api/tool-connections/{connectionId}/aggregator/discovery",
  "GET /api/tool-connections/{connectionId}/composio/apps",
  "POST /api/tool-connections/{connectionId}/composio/apps/sync",
  "POST /api/tool-connections/{connectionId}/composio/apps/refresh",
  "POST /api/tool-connections/{connectionId}/composio/apps/{toolkit}/setup",
  "POST /api/tool-connections/{connectionId}/composio/apps/{toolkit}/accounts",
  "GET /api/tool-connections/{connectionId}/activity",
  "GET /api/tool-connections/{connectionId}/test-agents",
  "GET /api/tool-connections/{connectionId}/test-agents/{agentId}/access",
  "POST /api/tool-connections/{connectionId}/test-calls",
  "GET /api/tool-connections/{connectionId}/test-calls/{actionRequestId}",
  "POST /api/agents/me/connections/{connectionId}/start-authorization",
  "POST /api/agents/me/connections/{connectionId}/token",
  "POST /api/tools/oauth/{connectionId}/start",
  "GET /api/tools/oauth/callback",
  "GET /api/tools/vercel-connect/callback",
  "GET /api/connection-intents/{interactionId}/setup-options",
  "POST /api/connection-intents/{interactionId}/phase",
  "POST /api/connection-intents/{interactionId}/complete",
  "POST /api/agents/{id}/connection-intents/{interactionId}/adopt",
  "POST /api/connection-intents/{interactionId}/decline",
  "GET /api/companies/{companyId}/tools/profiles",
  "POST /api/companies/{companyId}/tools/profiles",
  "GET /api/companies/{companyId}/tools/profiles/effective/agents/{agentId}",
  "GET /api/tool-profiles/{profileId}/new-tools",
  "PATCH /api/tool-profiles/{profileId}",
  "POST /api/tool-profiles/{profileId}/duplicate",
  "DELETE /api/tool-profiles/{profileId}",
  "POST /api/tool-profiles/{profileId}/new-tools/review",
  "POST /api/tool-profiles/{profileId}/entries",
  "PATCH /api/tool-profile-entries/{entryId}",
  "DELETE /api/tool-profile-entries/{entryId}",
  "POST /api/companies/{companyId}/tools/profiles/{profileId}/bind",
  "POST /api/companies/{companyId}/tools/profiles/{profileId}/unbind",
  "GET /api/companies/{companyId}/tools/runtime-slots",
  "POST /api/companies/{companyId}/tools/runtime-slots/{id}/stop",
  "POST /api/companies/{companyId}/tools/runtime-slots/{id}/restart",
  "GET /api/companies/{companyId}/tools/runtime-health",
  "GET /api/companies/{companyId}/tools/runs/{runId}/decisions",
  "GET /api/companies/{companyId}/tools/trust-rules",
  "GET /api/companies/{companyId}/tools/policies",
  "POST /api/companies/{companyId}/tools/policies/reorder",
  "POST /api/companies/{companyId}/tools/policies",
  "POST /api/companies/{companyId}/tools/policies/{policyId}/duplicate",
  "PATCH /api/companies/{companyId}/tools/policies/{policyId}",
  "DELETE /api/companies/{companyId}/tools/policies/{policyId}",
  "POST /api/companies/{companyId}/tools/action-requests/{actionRequestId}/trust-rule",
  "POST /api/companies/{companyId}/tools/trust-rules/{policyId}/revoke",
  "GET /api/companies/{companyId}/tools/stdio-templates",
  "POST /api/companies/{companyId}/tools/stdio-templates",
  "POST /api/companies/{companyId}/tools/stdio-templates/{templateId}/disable",
  "POST /api/companies/{companyId}/tools/mcp/import-json",
  "POST /api/companies/{companyId}/tools/policy/test",
  "GET /api/companies/{companyId}/tools/gateways",
  "POST /api/companies/{companyId}/tools/gateways",
  "PATCH /api/tool-gateway/gateways/{gatewayId}",
  "POST /api/tool-gateway/gateways/{gatewayId}/tokens",
  "POST /api/tool-gateway/gateway-tokens/{tokenId}/revoke",
  "POST /api/tool-gateway/action-requests/{id}/approve",
  "POST /api/tool-gateway/action-requests/{id}/decline",
  "POST /api/companies/{companyId}/email/inspect",
  "POST /api/companies/{companyId}/email/inboxes",
  "GET /api/companies/{companyId}/email/connections",
  "POST /api/companies/{companyId}/email/connections",
  "POST /api/companies/{companyId}/email/connections/{connectionId}/inspect",
  "POST /api/companies/{companyId}/email/connections/{connectionId}/check-address",
  "POST /api/email/inboxes/{endpointId}/control",
  "POST /api/email/inboxes/{endpointId}/reconnect",
  "POST /api/companies/{companyId}/email/deliveries/{publicationId}/resolve",
  // Chat endpoints expose provider credentials, identity mappings, access
  // policy, and replay controls. Every mounted handler asserts a board actor;
  // keep the generated security contract equally restrictive.
  "GET /api/slack/search/callback",
  "GET /api/companies/{companyId}/slack/endpoints/{endpointId}/capabilities",
  "GET /api/companies/{companyId}/slack/endpoints/{endpointId}/search",
  "PUT /api/companies/{companyId}/slack/endpoints/{endpointId}/search",
  "POST /api/companies/{companyId}/slack/endpoints/{endpointId}/search/connect",
  "DELETE /api/companies/{companyId}/slack/endpoints/{endpointId}/search",
  "GET /api/companies/{companyId}/chat-endpoints",
  "POST /api/companies/{companyId}/chat-endpoints",
  "GET /api/chat-endpoints/{endpointId}",
  "GET /api/chat-endpoints/{endpointId}/github/configuration",
  "PUT /api/chat-endpoints/{endpointId}/github/configuration",
  "POST /api/chat-endpoints/{endpointId}/github/verify",
  "PUT /api/chat-endpoints/{endpointId}/github/progress",
  "GET /api/chat-endpoints/{endpointId}/github/reviews",
  "GET /api/chat-endpoints/{endpointId}/github/reviews/{reviewId}",
  "GET /api/chat-endpoints/{endpointId}/github/repositories",
  "PUT /api/chat-endpoints/{endpointId}/github/repositories/access",
  "GET /api/chat-endpoints/{endpointId}/github/personal-connections",
  "POST /api/chat-endpoints/{endpointId}/github/identity",
  "POST /api/chat-endpoints/{endpointId}/github/people/lookup",
  "POST /api/chat-endpoints/{endpointId}/github/registration",
  "POST /api/chat-endpoints/{endpointId}/github/registration/restart",
  "PUT /api/chat-endpoints/{endpointId}/github/draft",
  "POST /api/chat-endpoints/{endpointId}/github/setup",
  "POST /api/chat-endpoints/{endpointId}/github/identity/start",
  "POST /api/chat-endpoints/{endpointId}/github/identity/confirm",
  "POST /api/chat-endpoints/{endpointId}/github/app",
  "POST /api/chat-endpoints/{endpointId}/github/repositories/refresh",
  "PATCH /api/chat-endpoints/{endpointId}",
  "POST /api/chat-endpoints/{endpointId}/setup",
  "POST /api/chat-endpoints/{endpointId}/setup-secret",
  "POST /api/chat-endpoints/{endpointId}/test",
  "POST /api/chat-endpoints/{endpointId}/finish",
  "GET /api/chat-endpoints/{endpointId}/test-status",
  "POST /api/chat-endpoints/{endpointId}/photon/inspect",
  "GET /api/chat-endpoints/{endpointId}/resources",
  "PUT /api/chat-endpoints/{endpointId}/resources",
  "GET /api/chat-endpoints/{endpointId}/principals",
  "POST /api/chat-endpoints/{endpointId}/principals/{principalId}/link-intent",
  "DELETE /api/chat-endpoints/{endpointId}/principals/{principalId}/link",
  "POST /api/chat-identity-links/confirm",
  "GET /api/chat-identity-links/preview",
  "POST /api/chat-identity-links/request-access",
  "GET /api/chat-endpoints/{endpointId}/conversations",
  "GET /api/chat-endpoints/{endpointId}/activity",
  "POST /api/chat-endpoints/{endpointId}/deliveries/{deliveryId}/replay",
  "POST /api/chat-endpoints/{endpointId}/publications/{publicationId}/replay",
  "POST /api/chat-endpoints/{endpointId}/publications/{publicationId}/resolve",
  "POST /api/chat-endpoints/{endpointId}/actions/{actionId}/resolve",
  "POST /api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications",
  "GET /api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications/{publicationId}/status",
  "GET /api/issues/{issueId}/chat-binding",
]);

const INSTANCE_ADMIN_OPERATIONS = new Set([
  "POST /api/companies",
  "POST /api/plugins/install",
  "POST /api/instance/database-backups",
  "POST /api/admin/users/{userId}/promote-instance-admin",
  "POST /api/admin/users/{userId}/demote-instance-admin",
  "PUT /api/admin/users/{userId}/company-access",
  // Fork: execution devices and Claude accounts across the instance.
  "GET /api/instance/ai-hosts",
  "POST /api/instance/ai-hosts",
  "PATCH /api/instance/ai-hosts/{hostId}",
  "DELETE /api/instance/ai-hosts/{hostId}",
  "PUT /api/instance/ai-hosts/{hostId}/environments",
  "GET /api/instance/ai-accounts",
  "PATCH /api/instance/ai-accounts/{accountId}",
  "POST /api/instance/ai-accounts/{accountId}/clear-limit",
  "DELETE /api/instance/ai-accounts/{accountId}",
  "GET /api/instance/ai-accounts/migration",
  "POST /api/instance/ai-accounts/migration/run",
  "GET /api/instance/devices",
  "PATCH /api/instance/devices/{deviceId}",
  "POST /api/instance/devices/{deviceId}/link-target",
]);

const CREATED_OPERATIONS = new Set([
  "POST /api/adapters/install",
  "POST /api/chat-endpoints/{endpointId}/setup-secret",
  "POST /api/companies/{companyId}/agent-hires",
  "POST /api/companies/{companyId}/agents",
  "POST /api/agents/{id}/keys",
  "POST /api/companies/{companyId}/approvals",
  "POST /api/approvals/{id}/comments",
  "POST /api/companies/{companyId}/assets/images",
  "POST /api/companies/{companyId}/logo",
  "POST /api/companies/{companyId}/onboarding-seed",
  "POST /api/cli-auth/challenges",
  "POST /api/board-api-keys",
  "POST /api/companies",
  "POST /api/companies/{companyId}/invites",
  "POST /api/companies/{companyId}/openclaw/invite-prompt",
  "POST /api/companies/{companyId}/cost-events",
  "POST /api/companies/{companyId}/finance-events",
  "POST /api/companies/{companyId}/secret-provider-configs",
  "POST /api/companies/{companyId}/environments",
  "POST /api/environments/{environmentId}/custom-image-setup-sessions",
  "POST /api/companies/{companyId}/goals",
  "POST /api/companies/{companyId}/labels",
  "POST /api/issues/{id}/documents/{key}/annotations",
  "POST /api/issues/{id}/documents/{key}/annotations/{threadId}/comments",
  "POST /api/routines/{id}/description/annotations",
  "POST /api/routines/{id}/description/annotations/{threadId}/comments",
  "POST /api/issues/{id}/work-products",
  "POST /api/issues/{id}/low-trust/promotions",
  "POST /api/issues/{id}/approvals",
  "POST /api/companies/{companyId}/issues",
  "POST /api/issues/{id}/children",
  "POST /api/issues/{id}/interactions",
  "POST /api/issues/{id}/comments",
  "POST /api/companies/{companyId}/issues/{issueId}/attachments",
  "POST /api/companies/{companyId}/projects",
  "POST /api/projects/{id}/access-members",
  "POST /api/projects/{id}/workspaces",
  "POST /api/companies/{companyId}/routines",
  "POST /api/companies/{companyId}/folders",
  "POST /api/companies/{companyId}/folders/ensure-my",
  "POST /api/routines/{id}/triggers",
  "POST /api/companies/{companyId}/secrets",
  "POST /api/companies/{companyId}/user-secret-definitions",
  "POST /api/companies/{companyId}/me/user-secrets",
  "POST /api/companies/{companyId}/skills",
  "POST /api/companies/{companyId}/skills/import",
  "POST /api/join-requests/{requestId}/claim-api-key",
  "POST /api/admin/users/{userId}/promote-instance-admin",
  "POST /api/plugins/install",
  "POST /api/instance/database-backups",
  "POST /api/companies/{companyId}/tools/applications",
  "POST /api/companies/{companyId}/tools/connections",
  "POST /api/companies/{companyId}/tools/action-requests/{actionRequestId}/trust-rule",
  "POST /api/companies/{companyId}/tools/gateways",
  "POST /api/tool-gateway/gateways/{gatewayId}/tokens",
  "POST /api/tool-gateway/sessions",
]);

const ACCEPTED_OPERATIONS = new Set([
  "POST /api/companies/{companyId}/email/send",
  "POST /api/companies/import",
  "POST /api/health/dev-server/restart",
  "POST /api/invites/{token}/accept",
]);

const FORBIDDEN_RESPONSE = {
  description: "Forbidden",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/Error" },
    },
  },
};

function operationKey(method: string, path: string) {
  return `${method.toUpperCase()} ${path}`;
}

function isVoiceSessionOperation(path: string) { return /^\/api\/companies\/\{companyId\}\/voice-(sessions|callbacks|phone|history)(?:\/|$)/.test(path); }
// Fork (finance): the signed device routes (doc/business-finance.md §6.2.7, §9.4).
function isBusinessFinanceDeviceOperation(path: string) { return /^\/api\/companies\/\{companyId\}\/business-finance\/device\/(?:check|ingest|rotate|status)$/.test(path); }

function isBoardOnlyOperation(method: string, path: string) {
  if (isVoiceSessionOperation(path)) return true;
  const key = operationKey(method, path);
  if (BOARD_ONLY_OPERATIONS.has(key)) return true;
  return BOARD_ONLY_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function resolveOperationAuthLevel(
  method: string,
  path: string,
): OpenApiAuthLevel {
  const key = operationKey(method, path);
  if (key === "GET /api/mcp/requests/{id}" || key === "GET /api/mcp/device"
      || key === "POST /api/mcp/requests/{id}/dot-pairing"
      || key === "POST /api/mcp/requests/{id}/dot-pairing/preview"
      || key === "GET /api/dot-mcp/requests/{id}"
      || key === "POST /api/dot-mcp/requests/{id}/dot-pairing"
      || key === "POST /api/dot-mcp/requests/{id}/dot-pairing/preview") return "public";
  if (path === "/api/mcp/setup" || path === "/api/mcp/device/consent" || path.startsWith("/api/mcp/requests/") || path.startsWith("/api/mcp/connections")) return "board";
  if (/^\/api\/companies\/\{companyId\}\/agents\/\{agentId\}\/dot-binding(?:\/event-test)?$/.test(path)) return "board";
  if (path === "/api/companies/{companyId}/dot-invitations") return "board";
  if (path === "/api/companies/{companyId}/muse-invitations"
      || /^\/api\/companies\/\{companyId\}\/agents\/\{agentId\}\/muse-binding(?:\/(?:verify|revoke|attest-stop|attest-detector-cleanup|qualification))?$/.test(path)) return "board";
  if (path === "/api/companies/{companyId}/grok-invitations"
      || /^\/api\/companies\/\{companyId\}\/agents\/\{agentId\}\/grok-binding(?:\/(?:routine|verify|retry|stop|recover))?$/.test(path)) return "board";
  // Fork (finance): public to board and agent credentials, but signed by the device key (§9.4, §12.2).
  if (PUBLIC_OPERATIONS.has(key) && isBusinessFinanceDeviceOperation(path)) return "device_signature";
  if (PUBLIC_OPERATIONS.has(key)) return "public";
  if (key === "POST /api/companies/{companyId}/agent-commentary") return "agent_heartbeat";
  if (method.toUpperCase() === "GET" && path.startsWith("/api/companies/{companyId}/agent-commentary")) return "board";
  if (key === "POST /api/mcp/project-tools" || key === "POST /api/companies/{companyId}/slack/tasks/{issueId}/tools") return "agent_run";
  if (RUNTIME_TOOLS_OPERATIONS.has(key)) return "runtime_tools";
  if (INSTANCE_ADMIN_OPERATIONS.has(key)) return "instance_admin";
  if (
    isBoardOnlyOperation(method, path) ||
    experimentalApiMetadata[`${method.toUpperCase()} ${path}`]?.boardOnly
  )
    return "board";
  return "authenticated";
}

function applyOperationStatusOverride(
  operation: Record<string, unknown>,
  fromStatus: string,
  toStatus: string,
) {
  const responses = operation.responses as Record<string, unknown> | undefined;
  if (!responses || !responses[fromStatus] || responses[toStatus]) return;
  responses[toStatus] = responses[fromStatus];
  delete responses[fromStatus];
}

function applyDocumentFixups(document: any): any {
  document.components ??= {};
  document.components.securitySchemes = {
    [BOARD_SESSION_AUTH_SCHEME]: {
      type: "apiKey",
      in: "cookie",
      name: "paperclip_session",
      description:
        "Board session cookie in authenticated mode. Paperclip uses Better Auth; cookie transport may vary by deployment.",
    },
    [BOARD_API_KEY_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Board API Key",
      description:
        "Board API key presented in the Authorization bearer header.",
    },
    [AGENT_BEARER_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Agent API Key or Agent JWT",
      description:
        "Agent API key or Paperclip-issued local agent JWT presented in the Authorization bearer header.",
    },
    [RUNTIME_TOOLS_BEARER_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Heartbeat-bound runtime tools token",
      description:
        "Scoped token bound to an active heartbeat run and presented in the Authorization bearer header. The GitHub credential endpoint requires the distinct github_credentials scope.",
    },
    [AGENT_RUN_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Task-bound agent JWT",
      description: "Paperclip-issued JWT bound to an active task run. Agent API keys, board sessions, and connection-only tokens are rejected.",
    },
    // Fork (finance): the device signature of the Finans device routes (doc/business-finance.md §9.4).
    [BUSINESS_FINANCE_DEVICE_SIGNATURE_SCHEME]: {
      type: "apiKey",
      in: "header",
      name: BUSINESS_DEVICE_HEADERS.signature,
      description: businessFinanceDeviceSignatureDescription,
    },
  };
  document.security = AUTHENTICATED_SECURITY;

  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const [method, operation] of Object.entries(
      pathItem as Record<string, any>,
    )) {
      const authLevel = resolveOperationAuthLevel(method, path);
      if (authLevel === "public") {
        operation.security = [];
      } else if (authLevel === "agent_run") {
        operation.security = [securityRequirement(AGENT_RUN_AUTH_SCHEME)];
      } else if (authLevel === "agent_heartbeat") {
        operation.security = [securityRequirement(AGENT_BEARER_AUTH_SCHEME)];
      } else if (authLevel === "runtime_tools") {
        operation.security = RUNTIME_TOOLS_SECURITY;
      } else if (authLevel === "authenticated") {
        operation.security = AUTHENTICATED_SECURITY;
      } else {
        operation.security = BOARD_SECURITY;
      }

      operation["x-paperclip-authorization"] =
        authLevel === "instance_admin"
          ? { actor: "board", instanceAdmin: true }
          : authLevel === "board"
            ? { actor: "board" }
            : authLevel === "agent_run"
              ? { actor: "agent", heartbeatBound: true, taskBound: true }
            : authLevel === "agent_heartbeat"
              ? { actor: "agent", heartbeatBound: true }
            : authLevel === "runtime_tools"
              ? { actor: "runtime_tools", heartbeatBound: true }
              : authLevel === "authenticated"
                ? { actor: "board_or_agent" }
                : { actor: "public" };

      if (isVoiceSessionOperation(path)) {
        operation.security = [{[BOARD_SESSION_AUTH_SCHEME]: []}];
        operation["x-paperclip-authorization"] = {actor: "board", sessionBound: true};
      }
      // Fork (finance): a device route takes only the device signature, never a board or agent credential.
      if (authLevel === "device_signature") {
        operation.security = [securityRequirement(BUSINESS_FINANCE_DEVICE_SIGNATURE_SCHEME)];
        operation["x-paperclip-authorization"] = { actor: "device_key" };
      }

      const key = operationKey(method, path);
      if (authLevel !== "public") {
        const responses = (operation.responses ??= {}) as Record<
          string,
          unknown
        >;
        if (!responses["403"]) {
          responses["403"] = FORBIDDEN_RESPONSE;
        }
      }
      if (CREATED_OPERATIONS.has(key)) {
        applyOperationStatusOverride(operation, "200", "201");
      }
      if (ACCEPTED_OPERATIONS.has(key)) {
        applyOperationStatusOverride(operation, "200", "202");
      }
    }
  }

  return document;
}

// ─── Health ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/liveness",
  tags: ["health"],
  summary: "Process startup status without database access",
  description: "Runs before actor/session resolution. Reports only in-memory startup recovery and the public build commit. Use /api/health for explicit database readiness or signed bootstrap. No workspace identity or control authority is granted.",
  responses: {
    200: r.ok(z.object({ status: z.literal("ok"), commit: z.string().nullable() }).strict()),
    503: { description: "Startup recovery is not complete", content: {
      "application/json": { schema: z.object({ status: z.literal("starting"), commit: z.string().nullable() }).strict() },
    } },
  },
});

registry.registerPath({
  method: "head",
  path: "/api/liveness",
  tags: ["health"],
  summary: "Process startup status without a response body",
  responses: { 200: { description: "Process startup recovery is complete" }, 503: { description: "Startup recovery is not complete" } },
});

// Shared by the healthy and database-unreachable responses: full details
// (including serverInfo) ride only on board/agent-actor responses.
const healthServerInfoSchema = z
  .object({
    processStartedAt: z.string().datetime(),
    git: z.union([
      z
        .object({
          available: z.literal(true),
          fullSha: z.string(),
          shortSha: z.string(),
          branchName: z.string().nullable(),
          subject: z.string(),
          committedAt: z.string().datetime().nullable(),
          localChanges: z.union([
            z
              .object({
                available: z.literal(true),
                hasLocalChanges: z.boolean(),
                stagedFileCount: z.number().int().nonnegative(),
                unstagedFileCount: z.number().int().nonnegative(),
                untrackedFileCount: z.number().int().nonnegative(),
              })
              .strict(),
            z
              .object({
                available: z.literal(false),
                unavailableReason: z.enum(["git_status_unavailable"]),
              })
              .strict(),
          ]),
        })
        .strict(),
      z
        .object({
          available: z.literal(false),
          unavailableReason: z.enum([
            "git_unavailable",
            "invalid_git_metadata",
          ]),
        })
        .strict(),
    ]),
  })
  .strict();

registry.registerPath({
  method: "get",
  path: "/api/health",
  tags: ["health"],
  summary: "Health check",
  responses: {
    200: r.ok(
      z.object({
        status: z.enum(["ok", "unhealthy"]),
        version: z.string().optional(),
        // Running build commit (full git SHA), or null when git metadata is
        // unavailable. Present on every response shape, including redacted ones.
        commit: z.string().nullable(),
        deploymentMode: z.string().optional(),
        cloud: z
          .object({
            managed: z.literal(true),
            managedBy: z.literal("paperclip-cloud"),
            stackSlug: z.string().nullable(),
            stackDisplayName: z.string().optional(),
            cloudBaseUrl: z.string().nullable(),
          })
          .strict()
          .optional(),
        bootstrapStatus: z.enum(["ready", "bootstrap_pending"]).optional(),
        bootstrapInviteActive: z.boolean().optional(),
        databaseBackup: z
          .object({
            enabled: z.boolean(),
            status: z.enum(["ok", "warning"]),
            backupDir: z.string().optional(),
            maxAgeHours: z.number().optional(),
            latestBackup: z
              .object({
                name: z.string(),
                path: z.string(),
                mtime: z.string().datetime(),
                ageHours: z.number(),
                sizeBytes: z.number(),
              })
              .nullable()
              .optional(),
            lastFailure: z
              .object({
                path: z.string(),
                mtime: z.string().datetime(),
                message: z.string(),
              })
              .nullable()
              .optional(),
            warnings: z.array(
              z.object({
                code: z.enum([
                  "database_backup_check_failed",
                  "database_backup_last_failure",
                  "database_backup_missing",
                  "database_backup_stale",
                ]),
                message: z.string(),
              }),
            ),
          })
          .optional(),
        warnings: z
          .array(
            z.object({
              code: z.string(),
              message: z.string(),
            }),
          )
          .optional(),
        serverInfo: healthServerInfoSchema.optional(),
      }),
    ),
    // The database-unreachable body still carries version and commit so
    // deployment tooling can verify the running build during an outage;
    // serverInfo rides only on full-details (board/agent) responses.
    503: {
      description: "Service unavailable",
      content: {
        "application/json": {
          schema: z.object({
            status: z.literal("unhealthy"),
            version: z.string(),
            serverVersion: z.string(),
            commit: z.string().nullable(),
            error: z.literal("database_unreachable"),
            serverInfo: healthServerInfoSchema.optional(),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/access-grants",
  tags: ["issues"],
  summary: "Grant a user or agent access to a private issue subtree",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(z.object({
      subjectType: z.enum(["user", "agent"]),
      subjectId: z.string().min(1),
    }).strict()),
  },
  responses: {
    200: r.ok(),
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/openapi.json",
  tags: ["health"],
  summary: "Get the generated OpenAPI document",
  responses: { 200: r.ok() },
});

// ─── Companies ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/cloud/stacks",
  tags: ["cloud"],
  summary: "List the current Cloud tenant user's stacks",
  responses: {
    200: r.ok(),
    403: r.forbidden,
    404: r.notFound,
    502: r.serverError,
    503: r.serverError,
    500: r.serverError,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies",
  tags: ["companies"],
  summary: "List companies",
  description:
    "Requires a board user. Instance admins can list the full directory; scope=accessible limits the list to companies the caller can enter.",
  request: {
    query: z.object({ scope: z.enum(["accessible"]).optional() }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies",
  tags: ["companies"],
  summary: "Create a company",
  request: { body: jsonBody(createCompanySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/stats",
  tags: ["companies"],
  summary: "Company stats",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}",
  tags: ["companies"],
  summary: "Get a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/artifacts",
  tags: ["companies"],
  summary: "List company artifacts",
  request: {
    params: z.object({ companyId: z.string() }),
    query: companyArtifactsQuerySchema,
  },
  responses: {
    200: {
      description: "Company artifact projection",
      content: {
        "application/json": {
          schema: companyArtifactsResponseSchema,
        },
      },
    },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/timeline",
  tags: ["companies"],
  summary: "Get company work timeline",
  request: {
    params: z.object({ companyId: z.string() }),
    query: workTimelineQuerySchema,
  },
  responses: {
    200: r.ok(workTimelineResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}",
  tags: ["companies"],
  summary: "Update a company",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateCompanySchema.partial()),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/branding",
  tags: ["companies"],
  summary: "Update company branding",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateCompanyBrandingSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/archive",
  tags: ["companies"],
  summary: "Archive a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}",
  tags: ["companies"],
  summary: "Delete a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/feedback-traces",
  tags: ["companies"],
  summary: "List company feedback traces",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/exports",
  tags: ["companies"],
  summary: "Export company data",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/exports/preview",
  tags: ["companies"],
  summary: "Preview company export",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/imports/preview",
  tags: ["companies"],
  summary: "Preview company import",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/imports/apply",
  tags: ["companies"],
  summary: "Apply company import",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

for (const [method, path, summary, body] of browserUseOperations) {
  registerCurrentRoute({
    method, path, summary, body, tags: ["Browser Use Cloud"],
    ...(path.endsWith("/viewer") ? { query: browserUseViewerSchema.partial() } : {}),
    responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
  });
}

// Voice endpoints accept current authenticated board sessions (or local implicit board),
// never agent keys or board API keys. Provider callbacks use signatures and are
// intentionally documented separately from this board API contract.
const voiceSessionResponseSchema = z.object({id:z.string().uuid(), companyId:z.string().uuid(), endpointId:z.string().uuid(), issueId:z.string().uuid(), assignedAgentId:z.string().uuid(), state:z.enum(VOICE_SESSION_STATES), mode:z.enum(["browser","inbound_phone","outbound_phone"]), generation:z.number().int(), callerAuthority:z.enum(["member","instance_admin","local_board","guest_intake","pending_approval"]), replyCursor:z.number().int(), createdAt:z.string(), expiresAt:z.string(), endedAt:z.string().nullable(), errorCode:z.string().nullable()}).strict();
const voiceMediaResponseSchema = z.object({sessionId:z.string().uuid(), generation:z.number().int(), transportToken:z.string(), transportUrl:z.string()}).strict();
const voiceStartResponseSchema = z.object({session:voiceSessionResponseSchema, media:voiceMediaResponseSchema.optional()}).strict();
for (const [method,path,summary,body,response] of [
  ["post","/api/companies/{companyId}/voice-sessions","Create or resume a caller-bound voice session",startVoiceSessionSchema,voiceStartResponseSchema],
  ["get","/api/companies/{companyId}/voice-sessions/{sessionId}","Inspect your current voice session",undefined,voiceSessionResponseSchema],
  ["post","/api/companies/{companyId}/voice-sessions/{sessionId}/end","End your call while preserving task work",undefined,voiceSessionResponseSchema],
  ["get","/api/companies/{companyId}/voice-sessions/{sessionId}/notification","Check for an approved reply notification",undefined,undefined],
  ["get","/api/companies/{companyId}/voice-sessions/{sessionId}/report","Read the safe transcript and separate provider charge",undefined,undefined],
  ["get","/api/companies/{companyId}/voice-history/{endpointId}","List your permitted completed and active calls",undefined,undefined],
  ["get","/api/companies/{companyId}/voice-callbacks/{endpointId}","Read your own saved callback preference",undefined,voiceCallbackPreferenceSchema],
  ["put","/api/companies/{companyId}/voice-callbacks/{endpointId}","Save your own number and callback consent",voiceCallbackPreferenceSchema,voiceCallbackPreferenceSchema],
  ["get","/api/companies/{companyId}/voice-phone/{endpointId}","Inspect the company's existing Speko number inventory",undefined,undefined],
  ["put","/api/companies/{companyId}/voice-phone/{endpointId}","Configure private calls or restricted guest intake",voicePhoneConfigurationSchema,undefined],
  ["get","/api/companies/{companyId}/voice-phone/{endpointId}/incoming","List current live calls awaiting authenticated approval",undefined,undefined],
  ["get","/api/companies/{companyId}/voice-phone/{endpointId}/history","List unapproved calls without private task bindings",undefined,undefined],
  ["post","/api/companies/{companyId}/voice-phone/{endpointId}/incoming/{callId}","Approve or deny this exact live call",voiceInboundDecisionSchema,undefined],
] as const) {
  registry.registerPath({method,path,tags:["voice-sessions"],summary,description:"Experimental Speko connection. Requires a current authenticated board session (or local implicit board), company membership and current task/connection authority. Agent keys and board API keys cannot act as a caller. Caller ID grants no private access. Media tokens are short-lived; durable provider credentials are never returned. Ending your owned call remains available after losing task access.",request:{params:z.object(Object.fromEntries([...path.matchAll(/\{([^}]+)\}/g)].map(m=>[m[1],z.string().uuid()]))),...(body?{body:jsonBody(body)}:{})},responses:{200:r.ok(response),...(method==="post" && path.endsWith("voice-sessions")?{201:r.ok(voiceStartResponseSchema)}:{}),400:r.badRequest,401:r.unauthorized,403:r.forbidden,404:r.notFound,409:r.conflict,422:r.unprocessable,429:{description:"Voice attempt limit reached"}}});
}

// Explicit task-bound email. Board setup and agent actions share the same vaulted
// connection, while automatic chat publication never applies to these endpoints.
registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/email/connections/{connectionId}/check-address",
  tags: ["Email"],
  summary: "Check for an existing AgentMail address using a saved credential",
  description: "Requires a board connection manager and enabled chat connectors. Read-only: does not create or reserve an inbox. A missing inbox returns unknown because AgentMail hides resources outside the credential scope; it is never proof of availability.",
  request: {
    params: z.object({ companyId: z.string().uuid(), connectionId: z.string().uuid() }),
    body: jsonBody(emailAddressCheckSchema),
  },
  responses: {
    200: r.ok(z.object({ address: z.string(), status: z.enum(["taken", "unknown"]) })),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound,
    422: r.unprocessable, 429: { description: "AgentMail request limit reached; retry later" },
    502: r.serverError,
  },
});
for (const [method, path, summary, body, success] of [
  ["get", "/api/companies/{companyId}/email/connections", "List accessible saved AgentMail API keys (metadata only)", undefined, 200],
  ["post", "/api/companies/{companyId}/email/connections", "Save AgentMail credential and access", emailConnectionSchema, 201],
  ["post", "/api/companies/{companyId}/email/connections/{connectionId}/inspect", "Inspect inboxes using a saved AgentMail credential", undefined, 200],
  ["get", "/api/companies/{companyId}/email/inboxes", "List authorized AgentMail inboxes", undefined, 200],
  ["post", "/api/companies/{companyId}/email/inspect", "Inspect AgentMail inboxes and verified domains for setup", z.object({ apiKey: z.string().min(1).max(4096) }).strict(), 200],
  ["post", "/api/companies/{companyId}/email/inboxes", "Create or attach an agent email inbox", emailEndpointSetupSchema, 201],
  ["post", "/api/email/inboxes/{endpointId}/control", "Pause, resume or disconnect an email inbox", z.object({ action: z.enum(["pause", "resume", "remove"]) }).strict(), 200],
  ["post", "/api/email/inboxes/{endpointId}/reconnect", "Reconnect the same email inbox", z.object({ apiKey: z.string().min(1).max(4096), receiveMode: z.enum(["websocket", "webhook"]) }).strict(), 200],
  ["post", "/api/companies/{companyId}/email/send", "Explicitly send email: start a child task or reply to a bound conversation", emailSendSchema, 202],
  ["get", "/api/companies/{companyId}/email/tasks/{issueId}", "Read a task's email thread, full text context, recipients and delivery outcomes", undefined, 200],
  ["get", "/api/companies/{companyId}/email/deliveries/{publicationId}", "Check queued, sent, delivered, failed or uncertain email delivery", undefined, 200],
  ["post", "/api/companies/{companyId}/email/deliveries/{publicationId}/resolve", "Resolve uncertain email after checking the provider", z.object({ outcome: z.enum(["sent", "failed"]), providerMessageId: z.string().min(1).max(998).optional() }).strict(), 200],
] as const) {
  registry.registerPath({ method, path, tags: ["Email"], summary,
    description: "AgentMail email connection. Available without the experimental chat setting. Internal comments never send email. Agent sends require assigned inbox and task ownership, active run authority, and configured action policies. Preserve the same idempotencyKey and payload across retries. New conversations create an email child task; replies require conversationId and replyToMessageId. Reply-all is deliberate and never includes Bcc.",
    request: { params: z.object(Object.fromEntries([...path.matchAll(/\{([^}]+)\}/g)].map(match => [match[1], z.string().uuid()]))), ...(body ? { body: jsonBody(body) } : {}) },
    responses: { [success]: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
  });
}

// Slack bot tools use the verified task/run identity; setup and search grants
// remain board-only and company/endpoint scoped.
for (const [method, path, summary, body] of [
  ["get", "/api/companies/{companyId}/slack/endpoints/{endpointId}/capabilities", "Inspect Slack bot capabilities and missing scopes", undefined],
  ["get", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search", "Read personal Slack search authorization status", undefined],
  ["put", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search", "Configure optional Slack search OAuth credentials", slackSearchConfigSchema],
  ["post", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search/connect", "Begin personal Slack search authorization", undefined],
  ["delete", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search", "Disconnect personal Slack search and invalidate pending authorization", undefined],
  ["post", "/api/companies/{companyId}/slack/tasks/{issueId}/tools", "Execute a task-bound Slack bot tool", slackToolCallSchema],
] as const) {
  registry.registerPath({ method, path, tags: ["chat-channels"], summary,
    description: "Experimental Slack task tools. Current company, endpoint, linked requester, task/run authority and action permissions are revalidated. Bot credentials remain server-side. Search grants never authorize writes or expand bot membership. Native search is unavailable until the runtime qualifies transient result handling.",
    request: { params: z.object(Object.fromEntries([...path.matchAll(/\{([^}]+)\}/g)].map(match => [match[1], z.string().uuid()]))), ...(body ? { body: jsonBody(body) } : {}) },
    responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
  });
}
registry.registerPath({ method: "get", path: "/api/slack/search/callback", tags: ["chat-channels"], summary: "Complete personal Slack search OAuth",
  description: "Requires the same signed-in user, single-use state, linked Slack identity and workspace; redirects to connector Access. Never accepts model-supplied identity.",
  request: { query: z.object({ state: z.string(), code: z.string() }) },
  responses: { 302: { description: "Redirect to connector Access" }, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

// ─── Chat Channels ─────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/chat-endpoints",
  tags: ["chat-channels"],
  summary: "List chat endpoints in a company",
  description:
    "Lists non-archived provider bot endpoints visible to the current board user. Endpoints are company-scoped.",
  request: { params: z.object({ companyId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatEndpointResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/chat-endpoints",
  tags: ["chat-channels"],
  summary: "Create a chat endpoint",
  description:
    "Creates one provider bot endpoint bound permanently to one Paperclip agent. Provider setup and verification happen in later calls.",
  request: {
    params: z.object({ companyId: z.string().uuid() }),
    body: jsonBody(createChatEndpointSchema),
  },
  responses: {
    201: r.ok(chatEndpointResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}",
  tags: ["chat-channels"],
  summary: "Get a chat endpoint",
  description:
    "Returns a chat endpoint only when it belongs to a company accessible to the current board user; an inaccessible endpoint is reported as not found.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

const githubConfigurationResponseSchema = z.object({
  companyId: z.string().uuid(),
  endpointId: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  configuration: githubChatConfigurationSchema,
  updatedByUserId: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
const githubPersonResponseSchema = z.object({ githubUserId: z.string(), login: z.string() });
const githubWizardInputSchema = z.object({ name: z.string().trim().min(1).max(34), ownerType: z.enum(["personal", "organization"]), ownerLogin: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/).optional() }).strict();
const githubWizardCheckSchema = z.object({ key: z.string(), label: z.string(), ok: z.boolean(), detail: z.string() });
const githubWizardResponseSchema = z.object({
  endpointId: z.string().uuid(), state: z.enum(["create", "install", "identity", "verify", "connected", "recovery", "enrollment"]),
  registration: z.object({ registrationUrl: z.string().url(), manifest: z.record(z.string(), z.unknown()), expiresAt: z.string() }).optional(),
  installationUrl: z.string().url().optional(), identity: githubPersonResponseSchema.extend({ avatarUrl: z.string().nullable() }).optional(),
  identityLinked: z.boolean().optional(), identityMethod: z.enum(["dedicated_app", "existing_connection"]).optional(),
  verification: z.object({ ready: z.boolean(), checks: z.array(githubWizardCheckSchema) }).optional(),
  runtimeChecks: z.array(githubWizardCheckSchema).optional(), message: z.string().optional(),
  restartableRegistrationId: z.string().uuid().optional(),
});
const githubReviewResponseSchema = z.object({
      id: z.string().uuid(), companyId: z.string().uuid(), endpointId: z.string().uuid(),
      issueId: z.string().uuid(), runId: z.string().uuid().nullable(), repositoryId: z.string(),
      repository: z.string(), pullNumber: z.number().int(), headSha: z.string(),
      configurationRevision: z.number().int(), state: z.enum(["queued", "running", "completed", "incomplete", "error", "superseded", "manual_required"]),
      assessment: githubReviewAssessmentSchema.nullable(),
      conclusion: z.enum(["success", "failure", "neutral", "action_required"]).nullable(),
      checkUrl: z.string().nullable(), summaryUrl: z.string().nullable(),
      createdAt: z.string(), updatedAt: z.string(),
    }).passthrough();
const githubBotOperations: Array<{
  method: string;
  suffix: string;
  summary: string;
  description: string;
  body?: z.ZodTypeAny;
  query?: z.ZodTypeAny;
  response: z.ZodTypeAny;
}> = [
  {
    method: "get", suffix: "configuration", summary: "Read GitHub bot review configuration",
    description: "Returns saved company-scoped configuration and its revision, or disabled defaults for an existing chat connection. Requires connection-management access.",
    response: githubConfigurationResponseSchema,
  },
  {
    method: "put", suffix: "configuration", summary: "Save GitHub bot review configuration",
    description: "Compares the configuration revision and rechecks members, sponsors, repositories, and agent tool governance. Does not change the bot's assigned agent or enable formal reviews implicitly.",
    body: updateGitHubChatConfigurationSchema, response: githubConfigurationResponseSchema,
  },
  {
    method: "post", suffix: "verify", summary: "Verify GitHub bot and assigned-agent capabilities",
    description: "Separately checks signed delivery, App identity, current repository permissions, effective tool access, and runtime support. Requires connection-management access.",
    response: z.object({ ready: z.boolean(), checks: z.array(z.object({ key: z.string(), label: z.string(), ok: z.boolean(), detail: z.string() })) }),
  },
  {
    method: "put", suffix: "progress", summary: "Save GitHub setup progress",
    description: "Saves the resumable wizard stage without granting access or bypassing verification.",
    body: z.object({ stage: z.enum(["setup", "connect", "install", "repositories", "verify", "identity", "behavior", "test"]) }).strict(),
    response: chatEndpointResponseSchema,
  },
  {
    method: "get", suffix: "reviews", summary: "List review evidence attached to Paperclip tasks",
    description: "Returns up to 100 newest review records for this endpoint. Each review references ordinary Paperclip tasks and runs; it is not an independent scheduler.",
    response: z.array(githubReviewResponseSchema),
  },
  {
    method: "get", suffix: "personal-connections", summary: "List the current user's GitHub identity connections",
    description: "Lists only the signed-in user's GitHub grants in this company. Shared and agent credentials cannot prove a person's identity.",
    response: z.array(z.object({ connectionId: z.string().uuid(), name: z.string(), status: z.string(), login: z.string().nullable(), enabled: z.boolean() })),
  },
  {
    method: "post", suffix: "identity", summary: "Verify or confirm your own GitHub identity",
    description: "Resolves the current user's personal connection and verifies GET /user with GitHub. Omitting confirmedGithubUserId previews the identity; supplying its exact ID explicitly confirms ownership after revalidation.",
    body: z.object({ connectionId: z.string().uuid(), confirmedGithubUserId: z.string().regex(/^[1-9][0-9]*$/).optional() }).strict(),
    response: githubPersonResponseSchema.extend({ avatarUrl: z.string().nullable(), connectionId: z.string().uuid(), grantId: z.string().uuid() }),
  },
  {
    method: "post", suffix: "people/lookup", summary: "Resolve a GitHub username to its stable identity",
    description: "Verifies the account with GitHub. Lookup does not grant bot access, link a teammate, or confer the sponsor's credentials.",
    body: z.object({ login: z.string().min(1).max(44) }).strict(), response: githubPersonResponseSchema,
  },
  {
    method: "post", suffix: "registration", summary: "Prepare GitHub App manifest registration",
    description: "Starts or resumes a private App under a personal account or organization. Supplying ownerType uses the two-screen wizard and Cloud callbacks, including localhost; omitting it preserves legacy direct registration. State remains bound to the member, company, draft, connection, agent, and trusted origin. Credentials are never returned.",
    body: githubWizardInputSchema.partial({ ownerType: true }).refine(value => value.ownerType !== "organization" || !!value.ownerLogin, "Enter the GitHub organization"),
    response: z.union([z.object({ expiresAt: z.string(), registrationUrl: z.string().url(), manifest: z.record(z.string(), z.unknown()) }), githubWizardResponseSchema]),
  },
  { method: "post", suffix: "registration/restart", summary: "Renew an expired unconsumed GitHub registration", description: "Connection managers must confirm that no App was created. Retries resume the same replacement registration; a claimed or uncertain exchange must use existing-App recovery.", body: z.object({ registrationId: z.string().uuid(), appNotCreated: z.literal(true) }).strict(), response: githubWizardResponseSchema },
  { method: "put", suffix: "draft", summary: "Save GitHub App setup choices", description: "Saves the App name and ownership choice on the same assigned draft. Requires connection-management access; creates no provider resources.", body: githubWizardInputSchema, response: z.object({ saved: z.literal(true) }) },
  { method: "post", suffix: "setup", summary: "Advance GitHub App setup", description: "Resumes credential delivery, installation discovery, repository import, and verification. Returns redacted progress or the required human action. Runtime execution is reported separately.", response: githubWizardResponseSchema },
  { method: "post", suffix: "identity/start", summary: "Authorize your identity with the dedicated GitHub App", description: "Starts a member-bound OAuth authorization with PKCE. Does not grant bot execution access through personal credentials.", response: z.object({ authorizationUrl: z.string().url() }) },
  { method: "post", suffix: "identity/confirm", summary: "Confirm the observed GitHub identity", description: "Confirms only the signed-in configuring member's expiring observed identity and resumes the same setup draft.", body: z.object({ githubUserId: z.string().regex(/^[1-9][0-9]*$/) }).strict(), response: githubWizardResponseSchema },
  {
    method: "post", suffix: "app", summary: "Connect an existing GitHub App",
    description: "Validates App identity with GitHub and vaults write-only credentials server-side. Installation and signed webhook delivery must still be verified.",
    body: z.object({ appId: z.string().regex(/^[1-9][0-9]*$/), privateKey: z.string().min(1).max(32000), webhookSecret: z.string().min(16).max(1024), clientId: z.string().min(1).max(128).optional(), clientSecret: z.string().min(1).max(1024).optional() }).strict().refine(value => !!value.clientId === !!value.clientSecret, "Supply both OAuth client credentials"),
    response: chatEndpointResponseSchema,
  },
  {
    method: "post", suffix: "repositories/refresh", summary: "Refresh repositories available to the bot installation",
    description: "Fetches current installation access from GitHub and reconciles resources while preserving Paperclip repository enablement. Return parameters alone never prove installation access.",
    response: z.array(chatEndpointResourceResponseSchema),
  },
  {
    method: "get", suffix: "reviews/{reviewId}", summary: "Get a GitHub review by ID",
    description: "Returns a review only within this accessible company and endpoint, including reviews older than the newest list page.",
    response: githubReviewResponseSchema,
  },
  {
    method: "get", suffix: "repositories", summary: "Search a page of GitHub bot repositories",
    description: "Company and endpoint-scoped repository access. Counts cover the whole connection; the search limits only returned rows.",
    query: gitHubRepositoryPageQuerySchema,
    response: z.object({ items: z.array(chatEndpointResourceResponseSchema), nextOffset: z.number().int().nullable(), totalCount: z.number().int(), enabledCount: z.number().int(), availableCount: z.number().int() }),
  },
  {
    method: "put", suffix: "repositories/access", summary: "Enable or disable all GitHub bot repositories",
    description: "Board connection managers only. Applies to every repository in this company-scoped endpoint regardless of search or pagination; unavailable repositories cannot be enabled.",
    body: toggleAllGitHubRepositoriesSchema, response: z.object({ success: z.literal(true) }),
  },
];
for (const operation of githubBotOperations) {
  registry.registerPath({
    method: operation.method,
    path: `/api/chat-endpoints/{endpointId}/github/${operation.suffix}`,
    tags: ["chat-channels"], summary: operation.summary, description: operation.description,
    request: {
      params: z.object({ endpointId: z.string().uuid(), ...(operation.suffix.includes("{reviewId}") ? { reviewId: z.string().uuid() } : {}) }),
      ...(operation.query ? { query: operation.query } : {}),
      ...(operation.body ? { body: jsonBody(operation.body) } : {}),
    },
    responses: {
      200: r.ok(operation.response), 400: r.badRequest, 401: r.unauthorized,
      403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable,
      502: { description: "GitHub returned an invalid response or unavailable capability" },
      503: { description: "GitHub is temporarily unavailable" },
    },
  });
}

registry.registerPath({
  method: "patch",
  path: "/api/chat-endpoints/{endpointId}",
  tags: ["chat-channels"],
  summary: "Update chat endpoint access behavior",
  description:
    "Updates the small set of user-configurable access toggles. Provider identity, assigned agent, delivery mode, and maximal provider capabilities are not mutable here.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(updateChatEndpointSchema),
  },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/setup",
  tags: ["chat-channels"],
  summary: "Configure or change chat endpoint lifecycle state",
  description:
    "Runs a setup or lifecycle action. `configure` and `reconnect` accept provider credentials (Slack: `botToken`, `signingSecret`; GitHub: `appId`, `privateKey` after Paperclip generates the webhook secret; Discord: `applicationId`, `guildId`, `botToken`; Microsoft Teams: `clientId`, `tenantId`, `clientSecret`; Telegram: `botToken`; iMessage Photon: `projectSecret`, with nonsecret `photon.projectId` and `photon.lineId` configuration). Credentials are stored as Paperclip secret references and are never returned. Other actions do not require credentials.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(configureChatEndpointSchema),
  },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
    429: { description: "Provider request limit reached; retry later" },
    502: { description: "Provider returned an invalid response; inspect provider health" },
    503: { description: "Provider temporarily unavailable; retry later" },
  },
});

registry.registerPath({
  method: "get", path: "/api/companies/{companyId}/chat-slack/setup-options", tags: ["chat-channels"],
  summary: "Discover Slack setup methods and the current user's authorized workspaces",
  description: "Managed setup is advertised only for approved Cloud deployments with the broker profile enabled. Self-hosted discovery makes no hosted-service requests. Grants are personal and company scoped.",
  request: { params: z.object({ companyId: z.string().uuid() }) }, responses: { 200: r.ok(slackSetupOptionsSchema), 401: r.unauthorized, 403: r.forbidden },
});
for (const action of ["authorize", "provision"] as const) registry.registerPath({
  method: "post", path: `/api/chat-endpoints/{endpointId}/slack/managed/${action}`, tags: ["chat-channels"],
  summary: action === "authorize" ? "Authorize a personal Slack manager workspace grant" : "Provision the saved managed Slack app",
  description: "Requires the selected managed method, company membership, connection-management permission and Cloud availability. Authorization state is actor/session bound and single use. Provisioning accepts a personal grant ID and idempotent request ID; no provider credentials or arbitrary manifests are accepted. Explicit reconnect uses reconnect=true with a fresh request ID to reinstall the saved app. Repeating that reconnect request returns its saved result without reinstalling a healthy connection.",
  request: { params: z.object({ endpointId: z.string().uuid() }), body: jsonBody(action === "authorize" ? slackSetupActionSchema : slackManagedProvisionSchema) },
  responses: { 200: r.ok(action === "authorize" ? slackManagerAuthorizationSchema : slackManagedResultSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});
registry.registerPath({
  method: "delete", path: "/api/companies/{companyId}/chat-slack/manager-grants/{grantId}", tags: ["chat-channels"],
  summary: "Revoke the current user's workspace grant for future managed provisioning",
  description: "Removes local manager credentials and invalidates pending manager authorization. Installed bots remain connected; this does not uninstall Slack apps.",
  request: { params: z.object({ companyId: z.string().uuid(), grantId: z.string().uuid() }) }, responses: { 204: { description: "Personal manager grant revoked" }, 401: r.unauthorized, 403: r.forbidden },
});
registry.registerPath({
  method: "get", path: "/api/chat-slack/managed/oauth/callback", tags: ["chat-channels"],
  summary: "Redeem a sealed manager authorization and return to Slack setup",
  description: "Authenticated, same-origin continuation with company, actor, session, endpoint revision and configured-origin checks. The broker handoff is single use; credentials are never returned to the browser. Explicit local development qualification accepts a Slack code instead of a broker claim; production ignores code.",
  request: { query: z.object({ state: z.string(), claim_id: z.string().optional(), code: z.string().optional(), error: z.string().optional() }) },
  responses: { 200: { description: "Same-origin continuation page" }, 303: { description: "Return to saved setup" }, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registry.registerPath({
  method: "post", path: "/api/chat-endpoints/{endpointId}/slack/test-message", tags: ["chat-channels"],
  summary: "Connect the current user's Slack identity and send a test DM",
  description: "Requires a board connection manager and active company membership. Reuses only the actor's verified identity in the same workspace; otherwise returns paginated account choices and sends a private connection challenge. The account holder must confirm it while signed in before linking or test delivery. Revoked and conflicting links cannot be overwritten. The request ID prevents duplicate or ambiguous sends from being replayed.",
  request: { params: z.object({ endpointId: z.string().uuid() }), body: jsonBody(slackTestMessageSchema) },
  responses: { 200: r.ok(slackTestMessageResultSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable, 429: { description: "Wait before sending another test message" } },
});

for (const action of ["registration", "install", "resume"] as const) {
  registry.registerPath({
    method: "post", path: `/api/chat-endpoints/{endpointId}/slack/${action}`, tags: ["chat-channels"],
    summary: { registration: "Create a Slack app for a saved draft", install: "Authorize installation of the saved Slack app", resume: "Connect already-vaulted Slack installation credentials" }[action],
    description: "Requires a board session, company membership, connection-management permission, and the chat connector rollout gate. Secrets are never returned. Creation request IDs are idempotent; uncertain creation requires an explicit checked-no-app confirmation before a new attempt. OAuth installation is bound to the initiating actor/session and expires in ten minutes.",
    request: { params: z.object({ endpointId: z.string().uuid() }), body: jsonBody(action === "registration" ? slackRegistrationSchema : slackSetupActionSchema) },
    responses: { 200: r.ok(action === "install" ? slackInstallAuthorizationSchema : chatEndpointResponseSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
  });
}
registry.registerPath({
  method: "get", path: "/api/chat-slack/oauth/callback", tags: ["chat-channels"],
  summary: "Complete Slack bot installation and return to the saved wizard",
  description: "Authenticated, actor/session-bound OAuth callback. State is claimed once before exchanging the code. Installation links the Slack installer to the initiating Paperclip account; reauthorization preserves an established account link. Cross-site browser navigation may receive a same-origin continuation before exchange.",
  request: { query: z.object({ state: z.string(), code: z.string().optional(), error: z.string().optional() }) },
  responses: { 200: { description: "Same-origin continuation page" }, 303: { description: "Return to saved Slack setup" }, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/setup-secret",
  tags: ["chat-channels"],
  summary: "Generate a GitHub webhook secret",
  description:
    "Generates and vaults a new GitHub webhook secret. The plaintext value is returned exactly once for entry in GitHub; normal endpoint reads expose only whether one is configured. Regeneration immediately rotates the server-side value.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    201: r.ok(chatEndpointSetupSecretResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/photon/inspect",
  tags: ["chat-channels"],
  summary: "Inspect Photon shared project or dedicated numbers for channel setup",
  description:
    "Requires a board user with connection-management access. The project secret is write-only input. Returns the project's actual allocation and eligibility for shared DMs or dedicated lines, never project secrets or minted line tokens. Responses are not cached. Inspection alone does not activate the channel.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(inspectPhotonProjectSchema),
  },
  responses: {
    200: r.ok(z.object({
      projectId: photonProjectIdSchema,
      projectName: z.string(),
      allocation: z.enum(["dedicated", "shared"]),
      eligible: z.boolean(),
      lines: z.array(z.object({
        lineId: photonLineIdSchema,
        phoneNumber: z.string(),
        eligible: z.boolean(),
        unavailableReason: z.string().optional(),
      }).strict()),
    }).strict()),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
    429: { description: "Photon request limit reached; retry later" },
    502: { description: "Photon returned an invalid response; inspect provider health" },
    503: { description: "Photon temporarily unavailable; retry later" },
  },
});

registry.registerPath({
  method: "post", path: "/api/chat-endpoints/{endpointId}/finish", tags: ["chat-channels"],
  summary: "Finish Slack or GitHub onboarding with an optional conversation test",
  description: "Requires verified provider delivery and an authorized identity linked to the current user. GitHub also checks the assigned agent’s current bot capabilities. Records that a full conversation test was not required.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: { 200: r.ok(chatEndpointResponseSchema), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registry.registerPath({
  method: "get", path: "/api/chat-endpoints/{endpointId}/test-status", tags: ["chat-channels"],
  summary: "Check for the current user's first setup message",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: { 200: r.ok(z.object({ messageReceivedAt: z.string().nullable() })), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});
registry.registerPath({
  method: "post", path: "/api/chat-identity-links/request-access", tags: ["chat-channels"],
  summary: "Request company membership using a private Slack identity link",
  description: "Creates a pending human join request for admin approval. Requires a valid, unexpired self-service token and a signed-in user. Does not grant access or link an identity.",
  request: { body: jsonBody(confirmChatIdentityLinkSchema) },
  responses: { 200: r.ok(z.object({ status: z.enum(["member", "pending_approval"]) })), 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/test",
  tags: ["chat-channels"],
  summary: "Complete a chat endpoint setup test",
  description:
    "Activates a verifying endpoint only after Paperclip has received a real provider event since the server-issued setup test boundary. iMessage Photon additionally requires a fresh linked sender's task and a successful outbound agent publication.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/resources",
  tags: ["chat-channels"],
  summary: "List destinations discovered for a chat endpoint",
  description:
    "Lists provider destinations such as Slack and Discord channels, Teams channels, GitHub repositories, Telegram chats, and iMessage Photon groups. Direct-message resources are intentionally omitted.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatEndpointResourceResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/chat-endpoints/{endpointId}/resources",
  tags: ["chat-channels"],
  summary: "Replace chat endpoint destination access",
  description:
    "Enables or disables known provider destinations. Every resource must belong to the endpoint, and an unavailable or removed provider destination cannot be enabled.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(replaceChatEndpointResourcesSchema),
  },
  responses: {
    200: r.ok(z.array(chatEndpointResourceResponseSchema)),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/principals",
  tags: ["chat-channels"],
  summary: "List external identities seen by a chat endpoint",
  description:
    "Lists provider identities and their explicit Paperclip identity-link status for this endpoint's provider account.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatPrincipalLinkResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/principals/{principalId}/link-intent",
  tags: ["chat-channels"],
  summary: "Create an external identity-link intent",
  description:
    "Creates a short-lived confirmation URL for a human external identity belonging to this endpoint. The signed-in Paperclip user must confirm the link separately.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      principalId: z.string().uuid(),
    }),
    body: jsonBody(createChatIdentityLinkIntentSchema),
  },
  responses: {
    201: r.ok(chatIdentityLinkIntentResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/chat-endpoints/{endpointId}/principals/{principalId}/link",
  tags: ["chat-channels"],
  summary: "Revoke an external identity link",
  description:
    "Revokes the endpoint-scoped link for the external identity. An inaccessible endpoint or missing link is reported as not found.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      principalId: z.string().uuid(),
    }),
  },
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-identity-links/preview",
  tags: ["chat-channels"],
  summary: "Preview an external identity-link intent",
  description:
    "Returns the company and provider identity that a valid, unexpired confirmation token would link. Admin-created links require company access. Private links issued to a signed Slack sender allow a signed-in recipient to preview that identity and request company access.",
  request: {
    query: z.object({ token: z.string().min(32).max(4096) }).strict(),
  },
  responses: {
    200: r.ok(chatIdentityLinkPreviewResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-identity-links/confirm",
  tags: ["chat-channels"],
  summary: "Confirm an external identity link",
  description:
    "Links the token's external identity to the currently signed-in Paperclip user after rechecking active company membership and canonical-link conflicts.",
  request: { body: jsonBody(confirmChatIdentityLinkSchema) },
  responses: {
    200: r.ok(chatIdentityLinkConfirmationResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/conversations",
  tags: ["chat-channels"],
  summary: "List external conversations and bound tasks",
  description:
    "Lists each durable provider conversation-to-Paperclip-task binding for the endpoint, including provider and task links and the latest publication state.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatConversationResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/activity",
  tags: ["chat-channels"],
  summary: "List chat endpoint delivery and publication activity",
  description:
    "Returns the endpoint's recent redacted inbound-delivery and outbound-publication ledger, including whether a failed item can be replayed. Supply limit (1–100) for a page object and follow nextCursor for older activity. Requests without pagination parameters retain the legacy recent-100 array.",
  request: { params: z.object({ endpointId: z.string().uuid() }), query: z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().max(256).optional() }) },
  responses: {
    200: r.ok(z.union([z.array(chatActivityResponseSchema), z.object({ items: z.array(chatActivityResponseSchema), nextCursor: z.string().nullable() })])),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/deliveries/{deliveryId}/replay",
  tags: ["chat-channels"],
  summary: "Replay a failed inbound chat delivery",
  description:
    "Retries a failed delivery only when it is already bound to a task. Concurrent or ineligible replay attempts return a conflict.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      deliveryId: z.string().uuid(),
    }),
  },
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/publications/{publicationId}/replay",
  tags: ["chat-channels"],
  summary: "Replay a failed chat publication",
  description:
    "Retries only a publication in `failed` state. Ambiguous `delivery_unknown` rows require an explicit operator resolution instead.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      publicationId: z.string().uuid(),
    }),
  },
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/publications/{publicationId}/resolve",
  tags: ["chat-channels"],
  summary: "Resolve an unconfirmed chat publication",
  description:
    "After checking the provider conversation, an operator may mark an ambiguous publication delivered, retry it while accepting duplicate risk, or cancel it. Every resolution is audited.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      publicationId: z.string().uuid(),
    }),
    body: jsonBody(resolveChatPublicationSchema),
  },
  responses: {
    204: r.noContent,
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/actions/{actionId}/resolve",
  tags: ["chat-channels"],
  summary: "Resolve an unconfirmed provider action",
  description:
    "After checking the provider, an operator may mark an ambiguous durable provider reply delivered, retry it while accepting duplicate risk, or cancel it. Slack slash-command task starts support explicit retry or cancel only. Paperclip never replays an ambiguous provider action automatically, and every resolution is audited.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      actionId: z.string().uuid(),
    }),
    body: jsonBody(resolveChatActionSchema),
  },
  responses: {
    204: r.noContent,
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications",
  tags: ["chat-channels"],
  summary: "Publish a Paperclip task comment to an external conversation",
  description:
    "Explicitly projects an eligible comment from the bound Paperclip task into the provider conversation. The endpoint, conversation, and comment must belong to the same binding. A Board send with an already-bound attachment returns 409 with code chat_board_send_attachments_already_bound and request-scoped details (endpointId, conversationId, idempotencyKey, attachmentIds). This durable rejection queues no publication and is replayed for the same key even if the file later becomes unbound. Correcting it requires an explicit new send identity. Other errors do not establish non-delivery.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      conversationId: z.string().uuid(),
    }),
    body: jsonBody(publishChatPublicationSchema),
  },
  responses: {
    201: r.ok(chatPublicationResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/chat-binding",
  tags: ["chat-channels", "issues"],
  summary: "Get a task's external chat binding",
  description:
    "Returns the task's current external conversation binding, or `null` when it has none. Requires a task UUID; synthetic agent-chat view IDs are invalid. A binding in another company is reported as not found.",
  request: { params: z.object({ issueId: z.string().uuid() }) },
  responses: {
    200: r.ok(externalChannelBindingResponseSchema.nullable()),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications/{publicationId}/status",
  tags: ["chat-channels"],
  summary: "Read authoritative delivery status for a Board publication batch",
  description:
    "Returns the complete ordered batch, its first unresolved part and separate delivered, waiting, declined, expired and cancelled counts. Dismissal is allowed only when every part is settled; a consent card or upload receipt is not final file delivery. This read-only endpoint never retries or sends provider messages. The original publication ID remains a stable batch anchor.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      conversationId: z.string().uuid(),
      publicationId: z.string().uuid(),
    }),
  },
  responses: {
    200: r.ok(
      z
        .object({
          publication: chatPublicationResponseSchema.pick({
            id: true,
            state: true,
            providerUrl: true,
            attempts: true,
            redactedError: true,
            nextAttemptAt: true,
            publishedAt: true,
            fileTransfer: true,
          }),
          total: z.number().int().positive(),
          published: z.number().int().nonnegative(),
          parts: z.array(
            chatPublicationResponseSchema.pick({
              id: true,
              state: true,
              providerUrl: true,
              attempts: true,
              redactedError: true,
              nextAttemptAt: true,
              publishedAt: true,
              fileTransfer: true,
            }),
          ),
          awaitingConsent: z.number().int().nonnegative(),
          declined: z.number().int().nonnegative(),
          expired: z.number().int().nonnegative(),
          cancelled: z.number().int().nonnegative(),
          settled: z.number().int().nonnegative(),
          canDismiss: z.boolean(),
        })
        .strict(),
    ),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Teams Catalog ──────────────────────────────────────────────────────────

for (const route of [
  ["get", "/api/teams/catalog", "List catalog teams"],
  ["get", "/api/teams/catalog/{catalogId}/files", "Get catalog team file"],
  ["get", "/api/teams/catalog/{catalogId}", "Get catalog team"],
  [
    "get",
    "/api/companies/{companyId}/teams/catalog/installed",
    "List installed catalog teams",
  ],
  [
    "post",
    "/api/companies/{companyId}/teams/catalog/{catalogId}/preview",
    "Preview catalog team install",
  ],
  [
    "post",
    "/api/companies/{companyId}/teams/catalog/{catalogId}/install",
    "Install catalog team",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["teams"],
    summary: route[2],
  });
}

// ─── Agents ──────────────────────────────────────────────────────────────────

registry.register("AgentAppearance", agentAppearanceSchema);
registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/agents/{agentId}/avatar",
  tags: ["agents"],
  summary: "Upload or reset an agent profile avatar",
  description: "Board users require agent_config:update permission to change company agent avatars. Agents can update only their own avatar. Task bridge and skill test credentials cannot change profiles. Upload a base64 raster image, or null to restore the preset portrait. Stored avatars use company-scoped private assets.",
  request: {
    params: z.object({ companyId: z.string().uuid(), agentId: z.string().uuid() }),
    body: jsonBody(setAgentAvatarSchema),
  },
  responses: {
    200: r.ok(z.object({ agentId: z.string().uuid(), appearance: agentAppearanceSchema, avatarUrl: z.string() })),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agent-avatars/{version}/{palette}/{file}",
  tags: ["agents"],
  summary: "Render or retrieve a public preset agent portrait",
  description: "On-demand PNG artwork; no agent or company lookup. Logical size determines face detail independently of density. Background defaults to transparent; paperclip-dark supplies the opaque Paperclip dark-mode background for Slack exports. Successful URLs are immutable for one year and return a content-derived ETag. Cache entries regenerate after deletion.",
  request: {
    params: z.object({
      version: z.literal("cap-v1"),
      palette: z.enum([...AGENT_PALETTE_IDS, "muted-dream"]),
      file: z.enum(CHARACTER_STATES.map(pose => `${pose}.png`)),
    }),
    query: z.object({
      size: z.enum(AGENT_AVATAR_SIZES.map(String)).optional().default("512"),
      scale: z.enum(["1", "2"]).optional().default("1"),
      background: z.enum(["transparent", "paperclip-dark"]).optional().default("transparent"),
    }).strict(),
  },
  responses: {
    200: { description: "PNG portrait; Cache-Control: public, max-age=31536000, immutable; ETag: SHA-256 of PNG bytes", content: { "image/png": { schema: { type: "string", format: "binary" } } } },
    304: { description: "If-None-Match matches the cached content ETag" },
    400: r.badRequest,
    429: { description: "Cold-render admission limit for this client; Cache-Control: no-store; Retry-After in seconds. Cached portraits remain available." },
    503: { description: "Retryable rendering/storage failure; Cache-Control: no-store; Retry-After: 5" },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/built-in-agents",
  tags: ["agents"],
  summary: "List built-in agent provisioning state",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/built-in-agents/{key}/status",
  tags: ["agents"],
  summary: "Get built-in agent bundle status",
  request: { params: z.object({ companyId: z.string(), key: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/built-in-agents/{key}/reconcile",
  tags: ["agents"],
  summary: "Reconcile built-in agent managed resources",
  request: {
    params: z.object({ companyId: z.string(), key: z.string() }),
    body: jsonBody(builtInAgentEmptyMutationSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/built-in-agents/{key}/provision",
  tags: ["agents"],
  summary: "Provision a built-in agent",
  request: {
    params: z.object({ companyId: z.string(), key: z.string() }),
    body: jsonBody(builtInAgentProvisionSchema),
  },
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/built-in-agents/{key}/reset",
  tags: ["agents"],
  summary: "Reset a built-in agent",
  request: { params: z.object({ companyId: z.string(), key: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

for (const route of [
  ["enable", "Enable a built-in routine schedule", 200],
  ["disable", "Disable a built-in routine schedule", 200],
  ["run", "Run a built-in routine once", 202],
] as const) {
  registry.registerPath({
    method: "post",
    path: `/api/companies/{companyId}/built-in-agents/{key}/routines/{routineKey}/${route[0]}`,
    tags: ["agents"],
    summary: route[1],
    request: {
      params: z.object({
        companyId: z.string(),
        key: z.string(),
        routineKey: z.string(),
      }),
      body: jsonBody(builtInAgentEmptyMutationSchema),
    },
    responses: {
      [route[2]]: r.ok(),
      400: r.badRequest,
      401: r.unauthorized,
      403: r.forbidden,
      404: r.notFound,
      409: r.conflict,
      422: r.unprocessable,
    },
  });
}

const summarySlotParams = z.object({
  companyId: z.string(),
  scopeKind: z.string(),
  slotKey: z.string(),
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
  tags: ["summaries"],
  summary: "Get a summary slot with its latest document and generation state",
  request: { params: summarySlotParams },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}/revisions",
  tags: ["summaries"],
  summary: "List dated revisions for a summary slot",
  request: { params: summarySlotParams },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}/generate",
  tags: ["summaries"],
  summary: "Manually generate (or refresh) a summary slot",
  request: {
    params: summarySlotParams,
    body: jsonBody(generateSummarySlotSchema),
  },
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
  tags: ["summaries"],
  summary: "Write a summary revision (Summarizer built-in agent only)",
  request: {
    params: summarySlotParams,
    body: jsonBody(writeSummarySlotSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/status-cards",
  tags: ["status-cards"],
  summary: "List status cards",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/status-cards",
  tags: ["status-cards"],
  summary: "Create a status card",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createStatusCardSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

for (const route of [
  ["get", "/api/status-cards/{id}", "Get a status card"],
  ["delete", "/api/status-cards/{id}", "Delete a status card"],
  ["post", "/api/status-cards/{id}/recompile", "Recompile a status card query"],
  [
    "get",
    "/api/status-cards/{id}/dry-run",
    "Execute stored status card queries without an LLM",
  ],
  ["get", "/api/status-cards/{id}/updates", "List status card updates"],
  [
    "get",
    "/api/status-cards/{id}/summary-revisions",
    "List status card summary revisions",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["status-cards"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "patch",
  path: "/api/status-cards/{id}",
  tags: ["status-cards"],
  summary: "Update, archive, or restore a status card",
  body: patchStatusCardSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/status-cards/{id}/refresh",
  tags: ["status-cards"],
  summary: "Refresh a status card",
  body: refreshStatusCardSchema,
});

registerCurrentRoute({
  method: "put",
  path: "/api/status-cards/{id}/query",
  tags: ["status-cards"],
  summary: "Write a compiled status card query",
  body: writeStatusCardQuerySchema,
});

registerCurrentRoute({
  method: "put",
  path: "/api/status-cards/{id}/summary",
  tags: ["status-cards"],
  summary: "Write a generated status card summary",
  body: writeStatusCardSummarySchema,
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agents",
  tags: ["agents"],
  summary: "List agents in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agents",
  tags: ["agents"],
  summary: "Create an agent",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createAgentSchema),
  },
  // Fork: the account pool's retired AI connection bindings.
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, ...retiredAiConnectionBindingResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agent-hires",
  tags: ["agents"],
  summary: "Hire an agent",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createAgentHireSchema),
  },
  // Fork: the account pool's retired AI connection bindings.
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, ...retiredAiConnectionBindingResponses },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-configurations",
  tags: ["agents"],
  summary: "List agent configurations for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/org",
  tags: ["agents"],
  summary: "Get org chart data",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me",
  tags: ["agents"],
  summary: "Get the current agent",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/inbox-lite",
  tags: ["agents"],
  summary: "Get current agent inbox (lite)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

const AgentSecretListResponseSchema = z.object({
  secrets: z.array(
    z.object({
      secretRef: z.string().guid(),
      key: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      delivery: z.enum(["env", "api", "both"]),
      projectionClass: z.string(),
      latestVersion: z.number().int().nonnegative(),
      versionSelector: z.union([
        z.literal("latest"),
        z.number().int().positive(),
      ]),
      resolvedVersion: z.number().int().positive(),
    }),
  ),
});

const createAgentSecretProposalSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("secret"),
      name: z.string().min(1),
      description: z.string().optional().nullable(),
      value: z.string().min(1),
      justification: z.string().min(1),
    }),
    z.object({
      kind: z.literal("binding"),
      secretId: z.string().guid().optional(),
      sourceConfigPath: z.string().min(1).optional(),
      secretProposalId: z.string().guid().optional(),
      targetAgentId: z.string().guid().optional(),
      configPath: z.string().min(1),
      justification: z.string().min(1),
    }),
  ])
  .superRefine((value, ctx) => {
    if (
      value.kind === "binding" &&
      [value.secretId, value.sourceConfigPath, value.secretProposalId].filter(
        (reference) => Boolean(reference),
      ).length !== 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide exactly one of secretId, sourceConfigPath, or secretProposalId",
      });
    }
  });

const approveSecretProposalSchema = z.object({
  cascade: z.boolean().optional(),
  overrides: z
    .object({
      name: z.string().min(1).optional(),
      description: z.string().optional().nullable(),
      providerConfigId: z.string().guid().optional().nullable(),
    })
    .optional(),
});

const rejectSecretProposalSchema = z.object({ reason: z.string().min(1) });

registry.registerPath({
  method: "post",
  path: "/api/agents/me/secret-proposals",
  tags: ["secrets"],
  summary: "Propose a company secret or agent secret binding",
  request: { body: jsonBody(createAgentSecretProposalSchema) },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/secret-proposals",
  tags: ["secrets"],
  summary: "List secret proposals visible to the current agent run",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/me/secret-proposals/{id}",
  tags: ["secrets"],
  summary: "Withdraw a pending secret proposal",
  request: { params: z.object({ id: z.string().guid() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

// Fork (agent knowledge, 2026-12-03): facts and advice saved for one agent, read by every run of it.
const agentKnowledgeEntryBody = z.object({
  body: z.string().min(1).max(1000),
  subjectKind: z.enum(["business_campaign"]).optional(),
  subjectId: z.string().guid().optional(),
  sourceIssueId: z.string().guid().optional(),
  sourceCommentId: z.string().guid().optional(),
  pinned: z.boolean().optional(),
});
const agentKnowledgeListQuery = z.object({
  subjectKind: z.enum(["business_campaign"]).optional(),
  subjectId: z.string().guid().optional(),
  includeArchived: z.enum(["true", "false"]).optional(),
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/knowledge",
  tags: ["agent-knowledge"],
  summary: "List the calling agent's knowledge entries",
  description: "A run-bound agent token of a standard key. The entries people and the agent saved for it, pinned first.",
  request: { query: agentKnowledgeListQuery },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/knowledge",
  tags: ["agent-knowledge"],
  summary: "Save a fact or advice to the calling agent's knowledge",
  description:
    "A run-bound agent token of a standard key. Saved with `source: agent` (never pinned); every later run of the agent " +
    "reads it in its run brief. At most 1000 characters; 422 `agent_knowledge_full` past 200 active entries.",
  request: { body: jsonBody(agentKnowledgeEntryBody) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/me/knowledge/{id}",
  tags: ["agent-knowledge"],
  summary: "Remove a knowledge entry the agent saved itself",
  description: "`{ \"archived\": true }` only; an entry a person saved stays (409).",
  request: { params: z.object({ id: z.string().guid() }), body: jsonBody(z.object({ archived: z.literal(true) })) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{agentId}/knowledge",
  tags: ["agent-knowledge"],
  summary: "List an agent's knowledge entries",
  description:
    "Board members of the agent's company. `canWrite` says whether the caller may change them: company owners and admins, " +
    "deciders of the agent's rooms and, for entries about a Finance campaign, the Finance owners and marketing deciders.",
  request: { params: z.object({ agentId: z.string().guid() }), query: agentKnowledgeListQuery },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{agentId}/knowledge",
  tags: ["agent-knowledge"],
  summary: "Save a fact or advice to an agent's knowledge",
  description: "Logged as `agent.knowledge_created` in the agent's company. Who may write: see the list route.",
  request: { params: z.object({ agentId: z.string().guid() }), body: jsonBody(agentKnowledgeEntryBody) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "patch",
  path: "/api/agent-knowledge/{id}",
  tags: ["agent-knowledge"],
  summary: "Change, pin, archive or restore a knowledge entry",
  description: "Logged as `agent.knowledge_updated`, `agent.knowledge_archived` or `agent.knowledge_restored`.",
  request: {
    params: z.object({ id: z.string().guid() }),
    body: jsonBody(z.object({ body: z.string().min(1).max(1000).optional(), pinned: z.boolean().optional(), archived: z.boolean().optional() })),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/secrets",
  tags: ["secrets"],
  summary: "List secrets accessible to the current agent run",
  responses: {
    200: {
      description: "Accessible secret metadata",
      content: {
        "application/json": { schema: AgentSecretListResponseSchema },
      },
    },
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/secrets/{key}/value",
  tags: ["secrets"],
  summary: "Fetch one secret value for the current agent run",
  request: { params: z.object({ key: z.string() }) },
  responses: {
    200: {
      description: "Decrypted secret value",
      content: {
        "application/json": {
          schema: z.object({
            key: z.string(),
            value: z.string(),
            version: z.number().int().positive(),
          }),
        },
      },
    },
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/connections/{connectionId}/token",
  tags: ["tools"],
  summary: "Mint a short-lived token for an agent connection",
  request: {
    params: z.object({ connectionId: z.string() }),
    body: jsonBody(connectionTokenRequestSchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/inbox/mine",
  tags: ["agents"],
  summary: "Get current agent assigned inbox items",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}",
  tags: ["agents"],
  summary: "Get an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/identity",
  tags: ["agents"],
  summary: "Get an agent's public cryptographic identity, or null before provisioning",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(z.object({
      algorithm: z.literal("Ed25519"),
      keyId: z.string(),
      publicKeyPem: z.string(),
      createdAt: z.string().datetime(),
    }).nullable()),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}",
  tags: ["agents"],
  summary: "Update an agent",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentSchema.omit({ permissions: true, spentMonthlyCents: true })),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    // Fork: the account pool's placement rules and retired AI connection bindings.
    ...agentSaveAiAccountPoolResponses,
    // Fork (2026-12-03): a new `reportsTo` for an agent of a room follows the rooms' agent tree rule.
    422: upstreamCodedError(
      "Unprocessable. `ai_account_incompatible`: a device of the new placement is unknown, or does not accept the agent's Claude account. `ai_connection_company_pool_retired` and `ai_connection_router_unsupported`: a retired AI connection binding. Fork (2026-12-03): a new `reportsTo` for an agent of a room is refused with `room_agent_manager_outside_room`, `room_agent_manager_required` or `room_lead_manager_not_lead` (the rooms' agent tree rule; the room page changes it). Other refusals carry their own codes.",
      ["ai_account_incompatible", aiAccountIncompatibleDetailsSchema],
      ["ai_connection_company_pool_retired"],
      ["ai_connection_router_unsupported"],
      ["room_agent_manager_outside_room", z.object({ code: z.literal("room_agent_manager_outside_room"), params: z.record(z.string(), z.unknown()) })],
      ["room_agent_manager_required", z.object({ code: z.literal("room_agent_manager_required"), params: z.record(z.string(), z.unknown()) })],
      ["room_lead_manager_not_lead", z.object({ code: z.literal("room_lead_manager_not_lead"), params: z.record(z.string(), z.unknown()) })],
    ),
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}",
  tags: ["agents"],
  summary: "Delete an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}/permissions",
  tags: ["agents"],
  summary: "Update agent permissions",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentPermissionsSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}/instructions-path",
  tags: ["agents"],
  summary: "Update agent instructions path",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentInstructionsPathSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/instructions-bundle",
  tags: ["agents"],
  summary: "Get agent instructions bundle",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}/instructions-bundle",
  tags: ["agents"],
  summary: "Update agent instructions bundle",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentInstructionsBundleSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/instructions-bundle/file",
  tags: ["agents"],
  summary: "Get agent file content or download its original bytes",
  request: { params: z.object({ id: z.string() }), query: z.object({ path: z.string(), download: z.enum(["true", "false"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/agents/{id}/instructions-bundle/file",
  tags: ["agents"],
  summary: "Upsert agent instructions file",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(upsertAgentInstructionsFileSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

for (const operation of [
  { suffix: "history", summary: "List immutable instruction revisions", query: z.object({ path: z.string().optional(), cursor: z.string().uuid().optional() }) },
  { suffix: "revision/{revisionId}", summary: "Read exact instruction content at a revision", query: z.object({ path: z.string().optional() }) },
  { suffix: "diff", summary: "Compare instruction revisions (exact common prefix, removed, added, suffix)", query: z.object({ path: z.string().optional(), from: z.string().uuid(), to: z.string().uuid() }) },
]) {
  registry.registerPath({ method: "get", path: `/api/agents/{id}/instructions-bundle/${operation.suffix}`, tags: ["agents"], summary: operation.summary,
    request: { params: operation.suffix.includes("revisionId") ? z.object({ id: z.string(), revisionId: z.string().uuid() }) : z.object({ id: z.string() }), query: operation.query },
    responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound } });
}
registry.registerPath({ method: "post", path: "/api/agents/{id}/instructions-bundle/restore", tags: ["agents"], summary: "Restore a pre-upgrade instruction snapshot into current files with compare-and-swap",
  request: { params: z.object({ id: z.string() }), body: jsonBody(restoreAgentInstructionSchema) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict } });

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/instructions-bundle/candidates",
  tags: ["agents"],
  summary: "List preserved instruction edits and collection diagnostics",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/instructions-bundle/candidates/{runId}/resolve",
  tags: ["agents"],
  summary: "Explicitly save a preserved instruction edit with compare-and-swap",
  request: {
    params: z.object({ id: z.string(), runId: z.string().uuid() }),
    body: jsonBody(resolveAgentInstructionCandidateSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}/instructions-bundle/file",
  tags: ["agents"],
  summary: "Delete agent file with compare-and-swap for managed storage",
  request: { params: z.object({ id: z.string() }), query: z.object({ path: z.string(), baseHash: z.string().regex(/^[a-f0-9]{64}$/).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/configuration",
  tags: ["agents"],
  summary: "Get agent configuration",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/config-revisions",
  tags: ["agents"],
  summary: "List agent config revisions",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/config-revisions/{revisionId}",
  tags: ["agents"],
  summary: "Get an agent config revision",
  request: { params: z.object({ id: z.string(), revisionId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/config-revisions/{revisionId}/rollback",
  tags: ["agents"],
  summary: "Roll back to a config revision",
  request: { params: z.object({ id: z.string(), revisionId: z.string() }) },
  // Fork: the account pool's placement rules.
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound, ...aiAccountPlacementResponses },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/runtime-state",
  tags: ["agents"],
  summary: "Get agent runtime state",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/runtime-state/reset-session",
  tags: ["agents"],
  summary: "Reset agent session",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resetAgentSessionSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/task-sessions",
  tags: ["agents"],
  summary: "List agent task sessions",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/skills",
  tags: ["agents"],
  summary: "List agent skills",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/skills/sync",
  tags: ["agents"],
  summary: "Sync desired skills onto an agent configuration",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(agentSkillSyncSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/keys",
  tags: ["agents"],
  summary: "List agent API keys",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/keys",
  tags: ["agents"],
  summary: "Create an agent API key",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createAgentKeySchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}/keys/{keyId}",
  tags: ["agents"],
  summary: "Delete an agent API key",
  request: { params: z.object({ id: z.string(), keyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/wakeup",
  tags: ["agents"],
  summary: "Wake up an agent",
  description:
    "Board failed-run retries supply failedRunId with reason retry_failed_run. Paperclip derives the exact request and current authorization; a chat retry may return a durable queued/deferred receipt before a run exists. Caller task/comment markers and fresh-session overrides do not authorize replay.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(wakeAgentSchema),
  },
  responses: {
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/lifecycle/retry",
  tags: ["agents"],
  summary: "Retry an incomplete agent lifecycle step",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/pause",
  tags: ["agents"],
  summary: "Pause an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/resume",
  tags: ["agents"],
  summary: "Resume an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/clear-error",
  tags: ["agents"],
  summary: "Clear an agent error",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/terminate",
  tags: ["agents"],
  summary: "Terminate an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/scheduler-heartbeats",
  tags: ["agents"],
  summary: "List scheduler heartbeats",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Adapters ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/models",
  tags: ["adapters"],
  summary: "List models for an adapter type and runner provider",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    query: z.object({
      provider: z
        .enum(["codex", "acpx", "opencode", "claude_managed", "aws_agentcore"])
        .optional(),
      environmentId: z.string().optional(),
      refresh: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/detect-model",
  tags: ["adapters"],
  summary: "Detect active model for an adapter",
  request: { params: z.object({ companyId: z.string(), type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/adapters/{type}/test-environment",
  tags: ["adapters"],
  summary: "Validate adapter environment access for a company",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    body: jsonBody(testAdapterEnvironmentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/auth-signal",
  tags: ["adapters"],
  summary:
    "Read the cheap host-local authentication signal for an adapter type",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    query: z.object({ environmentId: z.string().optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions",
  tags: ["adapters"],
  summary: "Start a company-scoped adapter device login",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    body: jsonBody(startAdapterLoginSessionSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions/active",
  tags: ["adapters"],
  summary: "Read the caller's active adapter device login session",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions/{sessionId}",
  tags: ["adapters"],
  summary: "Read an adapter device login session",
  request: {
    params: z.object({
      companyId: z.string(),
      type: z.string(),
      sessionId: z.string(),
    }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions/{sessionId}/cancel",
  tags: ["adapters"],
  summary: "Cancel an adapter device login session",
  request: {
    params: z.object({
      companyId: z.string(),
      type: z.string(),
      sessionId: z.string(),
    }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Issues ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/chats",
  tags: ["issues"],
  summary: "List the current board user's agent conversations",
  description: "Requires Agent Chat to be enabled. Returns accessible conversations in the company, ordered by most recent activity. Each agent has one conversation per user.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/issues",
  tags: ["issues"],
  summary: "List issues in a company",
  description:
    "Use `view=compact` for the board issue-list row contract. The default response remains the broad compatibility contract.",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ view: z.enum(["compact"]).optional() }).passthrough(),
  },
  responses: {
    200: r.ok(),
    304: { description: "Not Modified" },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/issues/summaries",
  tags: ["issues"],
  summary: "Get authorized recent-task summaries",
  description: "Accepts only the ids query parameter: one to five comma-separated UUIDs, bounded before deduplication. IDs are trimmed and normalized to lowercase. Repeated, array and nested query syntax is rejected, including mixed forms. Returns accessible, visible tasks in request order; unavailable IDs are omitted. This private, no-store read excludes full task and workspace enrichment.",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ ids: z.string().min(1).describe("One to five comma-separated task UUIDs; repeated query parameters are rejected") }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/issues",
  tags: ["issues"],
  summary: "Create an issue",
  description: "Title is optional when description contains the task prompt. The server seeds a provisional title from the first 120 characters of the whitespace-normalized prompt and asks the assigned agent to refine it early. Explicit titles are preserved.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createIssueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}",
  tags: ["issues"],
  summary: "Get an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/title",
  tags: ["issues"],
  summary: "Set a task title",
  description: "Changes only the title. onlyIfProvisional preserves an explicit title, including concurrent user edits. Agent callers must own the task's active run. Allowed in Ask and Plan modes.",
  request: { params: z.object({ id: z.string() }), body: jsonBody(setIssueTitleSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "patch",
  path: "/api/issues/{id}",
  tags: ["issues"],
  summary: "Update an issue",
  description:
    "When posting a comment, attachmentIds selects up to 20 unique uploaded attachments from this exact task and company. The comment, attachment binding, and issue update commit atomically. attachmentIds without a comment is rejected; Markdown links alone do not bind uploads. For a prepared backlog task, send exactly status=todo and expectedStatusVersion from the task response. The locked promotion returns 409 if the status or assignment changed. Other mutation fields with this guard return 422.",
  request: {
    params: z.object({ id: z.string() }),
    // Fork (release-work): `waitReason`, what a task set to blocked waits for.
    body: jsonBody(updateIssueSchema.partial().extend(releaseWorkIssueUpdateFields)),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    // Fork (design fix): an agent closing an open design fix's task.
    403: upstreamCodedError(
      "Forbidden. `design_fix_open`: an agent may not set a design fix's proposal task `done` or `cancelled` while " +
        "the fix is open and has a revision (unless its newest card was just approved); it posts the next revision " +
        "from the decider's reason, and only a person cancels a fix (`details.params.creativeItemId`). Other refusals " +
        "carry their own codes.",
      ["design_fix_open", z.object({ code: z.literal("design_fix_open"), params: z.object({ creativeItemId: z.string() }) })],
    ),
    404: r.notFound,
    409: r.conflict,
    // Fork (release-work): the release-wait refusals; `details.params` names the tasks the caller may read.
    422: upstreamCodedError(
      "Unprocessable. `release_wait_is_not_blocked`: a task of a release waits for a task of the same release; " +
        "finished work is done, not blocked, and keeps its release tag. `blocked_needs_wait`: `blocked` names no " +
        "blocker, pending question, unblock owner or `waitReason` (`error` is plain Turkish once the company has " +
        "rooms, upstream's English text otherwise; the rule is in `details.hint`). `wait_reason_requires_blocked`, " +
        "`wait_reason_needs_blocker`, `wait_person_not_member`: an invalid `waitReason`. Leaving `blocked` removes " +
        "the wait; a `labelIds` edit keeps the release label. Other refusals carry their own codes.",
      ["release_wait_is_not_blocked"],
      ["blocked_needs_wait"],
      ["wait_reason_requires_blocked"],
      ["wait_reason_needs_blocker"],
      ["wait_person_not_member"],
    ),
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/stalled-review-decision",
  tags: ["issues"],
  summary: "Resolve a stalled issue review",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(stalledReviewDecisionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}",
  tags: ["issues"],
  summary: "Delete an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/heartbeat-context",
  tags: ["issues"],
  summary: "Get issue heartbeat context",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/runner-goal",
  tags: ["issues"],
  summary: "Get the effective agent session goal for an issue",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({ agentId: z.string().optional() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/runner-goal/actions",
  tags: ["issues"],
  summary: "Queue a control action for an agent session goal",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(runnerGoalActionRequestSchema),
  },
  responses: {
    202: { description: "Goal control accepted" },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/workspace",
  tags: ["issues"],
  summary: "Inspect the task workspace and repository preparation state",
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/workspace",
  tags: ["issues"],
  summary: "Select a task workspace for the next normal admission",
  description: "Records workspace intent without restarting active work or changing the task's organizational project. Agents may select only for their bound task.",
  request: { params: z.object({ id: z.string().uuid() }), body: jsonBody(selectTaskWorkspaceSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/workspace/repositories",
  tags: ["issues"],
  summary: "Request repository preparation in the task workspace",
  description: "Queues an authorized repository for the next normal admission. The response does not claim the repository is available in an already-running provider session.",
  request: { params: z.object({ id: z.string().uuid() }), body: jsonBody(prepareWorkspaceRepositorySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/watchdog",
  tags: ["issues"],
  summary: "Get active issue watchdog",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/watchdog",
  tags: ["issues"],
  summary: "Create or update an issue watchdog",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(upsertIssueWatchdogSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/watchdog",
  tags: ["issues"],
  summary: "Disable an issue watchdog",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/work-products",
  tags: ["issues"],
  summary: "List issue work products",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({ refreshPullRequests: z.enum(["true"]).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/work-products",
  tags: ["issues"],
  summary: "Create an issue work product",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createIssueWorkProductSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/work-products/{workProductId}/review-document",
  tags: ["issues"],
  summary: "Ensure the review document for a Markdown work product",
  request: { params: z.object({ id: z.string(), workProductId: z.string() }) },
  responses: {
    200: r.ok(),
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    413: r.payloadTooLarge,
    415: r.unsupportedMediaType,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/work-products/{id}",
  tags: ["issues"],
  summary: "Update a work product",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateIssueWorkProductSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/work-products/{id}",
  tags: ["issues"],
  summary: "Delete a work product",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/documents",
  tags: ["issues"],
  summary: "List issue documents",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/documents/{key}",
  tags: ["issues"],
  summary: "Get an issue document",
  request: { params: z.object({ id: z.string(), key: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/documents/{key}",
  tags: ["issues"],
  summary: "Upsert an issue document",
  request: {
    params: z.object({ id: z.string(), key: z.string() }),
    body: jsonBody(upsertIssueDocumentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/documents/{key}",
  tags: ["issues"],
  summary: "Delete an issue document",
  request: { params: z.object({ id: z.string(), key: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/documents/{key}/revisions",
  tags: ["issues"],
  summary: "List issue document revisions",
  request: { params: z.object({ id: z.string(), key: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/documents/{key}/revisions/{revisionId}/restore",
  tags: ["issues"],
  summary: "Restore a document revision",
  request: {
    params: z.object({
      id: z.string(),
      key: z.string(),
      revisionId: z.string(),
    }),
    body: jsonBody(restoreIssueDocumentRevisionSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/comments",
  tags: ["issues"],
  summary: "List issue comments",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/comments",
  tags: ["issues"],
  summary: "Add a comment to an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(addIssueCommentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/comments/{commentId}",
  tags: ["issues"],
  summary: "Delete an issue comment",
  request: { params: z.object({ id: z.string(), commentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/privacy-constraints",
  tags: ["issues"],
  summary: "Get task privacy action constraints for an authorized manager",
  description: "Returns action hints without disclosing protected parent or project identity. Visibility writes recheck the current rules under the privacy-tree lock.",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(z.object({
      publicBlockedBy: z.enum(["parent", "project"]).nullable(),
      leavesPersonalProject: z.boolean(),
    }).strict()),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/access-grants",
  tags: ["issues"],
  summary: "List issue access grants",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/access-grants/{grantId}/revoke",
  tags: ["issues"],
  summary: "Revoke an issue access grant",
  request: { params: z.object({ id: z.string(), grantId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/approvals",
  tags: ["issues"],
  summary: "List issue approvals",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/approvals",
  tags: ["issues"],
  summary: "Link an approval to an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(linkIssueApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/approvals/{approvalId}",
  tags: ["issues"],
  summary: "Unlink an approval from an issue",
  request: { params: z.object({ id: z.string(), approvalId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/checkout",
  tags: ["issues"],
  summary: "Check out an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(checkoutIssueSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/release",
  tags: ["issues"],
  summary: "Release an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/read",
  tags: ["issues"],
  summary: "Mark an issue as read",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/read",
  tags: ["issues"],
  summary: "Mark an issue as unread",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/inbox-archive",
  tags: ["issues"],
  summary: "Archive issue from inbox",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(z.object({ userId: z.string().min(1).optional() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/inbox-archive",
  tags: ["issues"],
  summary: "Un-archive issue from inbox",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(z.object({ userId: z.string().min(1).optional() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/feedback-votes",
  tags: ["issues"],
  summary: "List issue feedback votes",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/feedback-votes",
  tags: ["issues"],
  summary: "Upsert a feedback vote",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(upsertIssueFeedbackVoteSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/feedback-traces",
  tags: ["issues"],
  summary: "List issue feedback traces",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/feedback-traces/{traceId}",
  tags: ["issues"],
  summary: "Get a feedback trace",
  request: { params: z.object({ traceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/feedback-traces/{traceId}/bundle",
  tags: ["issues"],
  summary: "Get a feedback trace bundle",
  request: { params: z.object({ traceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{issueId}/file-resources/availability",
  tags: ["issues"],
  summary: "Check whether issue workspace files can be opened",
  request: {
    params: z.object({ issueId: z.string() }),
    body: {
      required: true,
      content: {
        "application/json": { schema: workspaceFileAvailabilityRequestSchema },
      },
    },
  },
  responses: {
    200: r.ok(workspaceFileAvailabilityResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/file-resources/list",
  tags: ["issues"],
  summary: "List workspace files for an issue",
  request: {
    params: z.object({ issueId: z.string() }),
    query: workspaceFileListQuerySchema,
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/file-resources/resolve",
  tags: ["issues"],
  summary: "Resolve an issue workspace file",
  request: {
    params: z.object({ issueId: z.string() }),
    query: workspaceFileResourceQuerySchema,
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/file-resources/content",
  tags: ["issues"],
  summary: "Read issue workspace file content",
  request: {
    params: z.object({ issueId: z.string() }),
    query: workspaceFileResourceQuerySchema,
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/attachments",
  tags: ["issues"],
  summary: "List issue attachments",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/labels",
  tags: ["issues"],
  summary: "List labels in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/labels",
  tags: ["issues"],
  summary: "Create a label",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createIssueLabelSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/labels/{labelId}",
  tags: ["issues"],
  summary: "Delete a label",
  request: { params: z.object({ labelId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Projects ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/project-repositories",
  tags: ["projects"],
  summary: "Discover GitHub repositories available to the current board user",
  description:
    "Deduplicates repositories across usable personal and company-shared GitHub connections. Failed connections are reported without discarding successful results.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(
      z.object({
        repositories: z.array(
          z.object({
            id: z.string(),
            fullName: z.string(),
            url: z.string(),
            private: z.boolean().optional(),
            connections: z.array(z.string()),
          }),
        ),
        connectionCount: z.number().int().nonnegative(),
        failedConnectionCount: z.number().int().nonnegative(),
      }),
    ),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/projects/{id}/repositories",
  tags: ["projects"],
  summary: "Replace selected GitHub source repositories",
  description:
    "Saves provider IDs transactionally, refreshes canonical names and URLs, and preserves legacy workspace URLs. Unavailable existing selections can remain; new selections must be available to the caller.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      createProjectSchema.pick({ repositoryIds: true }).required(),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/projects",
  tags: ["projects"],
  summary: "List projects in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/projects",
  tags: ["projects"],
  summary: "Create a project",
  description:
    "The optional repositoryIds field selects GitHub source repositories and requires a board caller. It cannot be combined with workspace. All selections are validated before the project and repository workspaces are created atomically.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createProjectSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}",
  tags: ["projects"],
  summary: "Get a project",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/projects/{id}",
  tags: ["projects"],
  summary: "Update a project",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateProjectSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/projects/{id}",
  tags: ["projects"],
  summary: "Delete a project",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/access-members",
  tags: ["projects"],
  summary: "List project access members",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/access-members",
  tags: ["projects"],
  summary: "Add a project access member",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(addProjectAccessMemberSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/projects/{id}/access-members/{memberId}",
  tags: ["projects"],
  summary: "Remove a project access member",
  request: { params: z.object({ id: z.string(), memberId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/workspaces",
  tags: ["projects"],
  summary: "List project workspaces",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces",
  tags: ["projects"],
  summary: "Create a project workspace",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createProjectWorkspaceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/projects/{id}/workspaces/{workspaceId}",
  tags: ["projects"],
  summary: "Update a project workspace",
  request: {
    params: z.object({ id: z.string(), workspaceId: z.string() }),
    body: jsonBody(updateProjectWorkspaceSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/projects/{id}/workspaces/{workspaceId}",
  tags: ["projects"],
  summary: "Delete a project workspace",
  request: { params: z.object({ id: z.string(), workspaceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Routines ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/routines",
  tags: ["routines"],
  summary: "List routines in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/routines",
  tags: ["routines"],
  summary: "Create a routine",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createRoutineSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/routines/{id}",
  tags: ["routines"],
  summary: "Get a routine",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/routines/{id}",
  tags: ["routines"],
  summary: "Update a routine",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateRoutineSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/routines/{id}/runs",
  tags: ["routines"],
  summary: "List runs for a routine",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/routines/{id}/run",
  tags: ["routines"],
  summary: "Manually run a routine",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(runRoutineSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/routines/{id}/triggers",
  tags: ["routines"],
  summary: "Create a routine trigger",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createRoutineTriggerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/routine-triggers/{id}",
  tags: ["routines"],
  summary: "Update a routine trigger",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateRoutineTriggerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/routine-triggers/{id}",
  tags: ["routines"],
  summary: "Delete a routine trigger",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/routine-triggers/{id}/rotate-secret",
  tags: ["routines"],
  summary: "Rotate a routine trigger secret",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(rotateRoutineTriggerSecretSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/routine-triggers/public/{publicId}/fire",
  tags: ["routines"],
  summary: "Fire a public routine trigger",
  request: { params: z.object({ publicId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

// ─── Goals ───────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/goals",
  tags: ["goals"],
  summary: "List goals in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/goals",
  tags: ["goals"],
  summary: "Create a goal",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createGoalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/goals/{id}",
  tags: ["goals"],
  summary: "Get a goal",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/goals/{id}",
  tags: ["goals"],
  summary: "Update a goal",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateGoalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/goals/{id}",
  tags: ["goals"],
  summary: "Delete a goal",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Secrets ─────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secret-providers",
  tags: ["secrets"],
  summary: "List secret providers",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secrets/catalog",
  tags: ["secrets"],
  summary:
    "List secret metadata (id, name, key, status) — accessible to agents",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secrets",
  tags: ["secrets"],
  summary: "List secrets in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/secrets",
  tags: ["secrets"],
  summary: "Create a secret",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createSecretSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secret-proposals",
  tags: ["secrets"],
  summary: "List company secret proposals for board review",
  request: {
    params: z.object({ companyId: z.string().guid() }),
    query: z.object({
      status: z
        .enum(["pending", "approved", "rejected", "withdrawn", "expired"])
        .optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/secret-proposals/{id}/approve",
  tags: ["secrets"],
  summary: "Approve and execute a secret proposal as the approving board user",
  request: {
    params: z.object({ companyId: z.string().guid(), id: z.string().guid() }),
    body: jsonBody(approveSecretProposalSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/secret-proposals/{id}/reject",
  tags: ["secrets"],
  summary: "Reject a pending secret proposal and dependent bindings",
  request: {
    params: z.object({ companyId: z.string().guid(), id: z.string().guid() }),
    body: jsonBody(rejectSecretProposalSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/secrets/{id}",
  tags: ["secrets"],
  summary: "Update a secret",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateSecretSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/secrets/{id}/rotate",
  tags: ["secrets"],
  summary: "Rotate a secret",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(rotateSecretSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/secrets/{id}",
  tags: ["secrets"],
  summary: "Delete a secret",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/user-secret-definitions",
  tags: ["secrets"],
  summary: "List user secret definitions",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/user-secret-definitions",
  tags: ["secrets"],
  summary: "Create a user secret definition",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createUserSecretDefinitionSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/user-secret-definitions/{definitionId}",
  tags: ["secrets"],
  summary: "Update a user secret definition",
  request: {
    params: z.object({ companyId: z.string(), definitionId: z.string() }),
    body: jsonBody(updateUserSecretDefinitionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/user-secret-definitions/{definitionId}",
  tags: ["secrets"],
  summary: "Delete a user secret definition",
  request: {
    params: z.object({ companyId: z.string(), definitionId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/user-secret-definitions/{definitionId}/coverage",
  tags: ["secrets"],
  summary: "Get user secret definition coverage",
  request: {
    params: z.object({ companyId: z.string(), definitionId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/me/user-secrets",
  tags: ["secrets"],
  summary: "List my user secret values",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/me/user-secrets",
  tags: ["secrets"],
  summary: "Create my user secret value",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createUserSecretValueSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/me/user-secrets/{secretId}",
  tags: ["secrets"],
  summary: "Update my user secret value",
  request: {
    params: z.object({ companyId: z.string(), secretId: z.string() }),
    body: jsonBody(updateUserSecretValueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/me/user-secrets/{secretId}/rotate",
  tags: ["secrets"],
  summary: "Rotate my user secret value",
  request: {
    params: z.object({ companyId: z.string(), secretId: z.string() }),
    body: jsonBody(rotateUserSecretValueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/me/user-secrets/{secretId}",
  tags: ["secrets"],
  summary: "Delete my user secret value",
  request: {
    params: z.object({ companyId: z.string(), secretId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Approvals ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/approvals",
  tags: ["approvals"],
  summary: "List approvals in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/approvals",
  tags: ["approvals"],
  summary: "Create an approval",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createApprovalSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    // Fork (departments): an agent's board approval request carries a decision category and a short card.
    422: upstreamCodedError(
      "Unprocessable. `decision_card_invalid`: in a company with rooms, a `request_board_approval` an agent asks " +
        "for needs `decisionCategory` and a short `decisionCard`; `details.problems` lists every fix. Other refusals " +
        "carry their own codes.",
      ["decision_card_invalid", z.object({ code: z.literal("decision_card_invalid"), problems: z.array(z.string()) })],
    ),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/approvals/{id}",
  tags: ["approvals"],
  summary: "Get an approval",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/approvals/{id}/issues",
  tags: ["approvals"],
  summary: "List issues linked to an approval",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/approve",
  tags: ["approvals"],
  summary: "Approve an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resolveApprovalSchema),
  },
  // Fork: the account pool's placement rules for a hire's environment.
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, ...aiAccountPlacementResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/reject",
  tags: ["approvals"],
  summary: "Reject an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resolveApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/request-revision",
  tags: ["approvals"],
  summary: "Request revision on an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(requestApprovalRevisionSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/resubmit",
  tags: ["approvals"],
  summary: "Resubmit an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resubmitApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/approvals/{id}/comments",
  tags: ["approvals"],
  summary: "List approval comments",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/comments",
  tags: ["approvals"],
  summary: "Add a comment to an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(addApprovalCommentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Agent feedback ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-commentary",
  tags: ["agents"],
  summary: "Browse agent suggestions and complaints",
  description: "Board-only. Requires company membership and commentary:view, granted by default to all human company roles. Source-task privacy filters both previews and counts. Returns items, total, limit and offset; previews contain at most 280 characters and omit full bodies.",
  request: { params: z.object({ companyId: z.string() }), query: agentCommentaryQuerySchema },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-commentary/{id}",
  tags: ["agents"],
  summary: "Read a full agent commentary message",
  description: "Same board, permission and task-privacy gates as the list. Returns the full body with agent, task and run context. Foreign-company and invisible entries return 404.",
  request: { params: z.object({ companyId: z.string(), id: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

const agentCommentaryAcknowledgementSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["complaint", "suggestion"]),
  createdAt: z.string().datetime(),
  replayed: z.boolean(),
}).strict();

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agent-commentary",
  tags: ["agents"],
  summary: "Submit internally attributed agent feedback",
  description: "Requires an active legacy agent run: a run-bound agent JWT, or an agent API key with X-Paperclip-Run-Id. Attribution is derived from authority; ownership fields are rejected. Equivalent replay returns the existing acknowledgement. Native runs use their bound feedback tools. Failure must not interrupt the primary task or trigger retries.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(submitAgentCommentarySchema),
  },
  responses: {
    200: r.ok(agentCommentaryAcknowledgementSchema),
    201: { ...r.ok(agentCommentaryAcknowledgementSchema), description: "Feedback stored" },
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict,
    503: { description: "Feedback storage unavailable; continue the primary task without retrying" },
  },
});

// ─── Costs ───────────────────────────────────────────────────────────────────

const costReportQuerySchema = z.object({
  period: z.enum(["month", "all"]).optional().describe("Defaults to the current UTC month. All-time cannot be combined with date bounds."),
  from: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional().describe("Inclusive start bound."),
  to: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional().describe("Inclusive end bound; must not precede from."),
});

const costSummaryPaths = [
  "summary",
  "by-agent",
  "by-user",
  "by-agent-model",
  "by-provider",
  "by-biller",
  "by-project",
  "finance-summary",
  "finance-by-biller",
  "finance-by-kind",
  "finance-events",
  "window-spend",
  "quota-windows",
  "subscriptions",
  "data-quality",
] as const;

for (const segment of costSummaryPaths) {
  registry.registerPath({
    method: "get",
    path: `/api/companies/{companyId}/costs/${segment}`,
    tags: ["costs"],
    summary: `Cost report: ${segment}`,
    request: {
      params: z.object({ companyId: z.string() }),
      ...(!["window-spend", "quota-windows"].includes(segment) ? {
        query: segment === "finance-events" ? costReportQuerySchema.extend({ limit: z.coerce.number().int().min(1).max(500).optional() }) : costReportQuerySchema,
      } : {}),
    },
    responses: { 200: r.ok(), 401: r.unauthorized },
  });
}

registry.registerPath({ method: "post", path: "/api/companies/{companyId}/costs/retry-accounting", tags: ["costs"],
  summary: "Retry recording a run's saved cost data",
  description: "Requires company cost-read and board write access. Viewers and agents cannot retry. Replays accounting evidence only; never starts provider work or invents missing usage.",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(retryAccountingSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({ method: "post", path: "/api/companies/{companyId}/costs/subscriptions/refresh", tags: ["costs"],
  summary: "Refresh connected subscription estimates in the background",
  description: "Board members only. Probes only credentials the caller can use. Successful observations are cached for six hours; provider failures retain prior estimates. No inference requests, invoices, or budget charges are created.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 202: { description: "Background refresh accepted" }, 401: r.unauthorized, 403: r.forbidden,
    429: { description: "Discovery capacity is full; retry the request later" } },
});
registry.registerPath({ method: "patch", path: "/api/companies/{companyId}/costs/subscriptions/{subscriptionId}", tags: ["costs"],
  summary: "Set a subscription price or end tracking",
  description: "Owner only for personal subscriptions; connection managers for shared subscriptions. Appends price history from now. Expected revision prevents lost updates. Ending tracking does not cancel provider billing. Monthly estimates never change recorded charges or agent budgets.",
  request: { params: z.object({ companyId: z.string(), subscriptionId: z.string().uuid() }), body: jsonBody(subscriptionPriceSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registry.registerPath({ method: "post", path: "/api/companies/{companyId}/costs/subscriptions/{subscriptionId}/link", tags: ["costs"],
  summary: "Link duplicate subscription accounts",
  description: "Requires editing permission on both accounts in this company. Combines their usage, counts the fee once, and keeps the target price. Historical run IDs and price history are preserved.",
  request: { params: z.object({ companyId: z.string(), subscriptionId: z.string().uuid() }), body: jsonBody(mergeSubscriptionsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/cost-events",
  tags: ["costs"],
  summary: "Record a cost event",
  description: "Amounts are USD cents, including fractional cents. Decimal strings preserve exact nanodollar precision. Reuse the idempotency key and original receipt on retries; conflicting reuse returns 409.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createCostEventSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/finance-events",
  tags: ["costs"],
  summary: "Record a finance event",
  description: "Amounts accept exact decimal cents in the recorded currency. Credits use a nonnegative amount with direction credit. No currency conversion is inferred. Receipt-key conflicts return 409.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createFinanceEventSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 409: r.conflict },
});

for (const [suffix, summary] of [
  ["health", "Inspect pending receipts, unpriced charges, cancellation backlog, and held reservations"],
  ["inspect", "Independently compare ledger evidence and stored totals"],
  ["invoices", "List imported provider invoices"],
  ["invoices/{invoiceId}", "Review exact invoice matches and unresolved differences"],
  ["events/{eventId}/adjustments", "Read append-only correction history and prior pricing evidence"],
] as const) {
  registry.registerPath({
    method: "get", path: `/api/companies/{companyId}/accounting/${suffix}`, tags: ["costs"], summary,
    description: "Company-scoped board access is required. Board viewers may inspect; agents cannot access operator accounting evidence.",
    request: { params: z.object({ companyId: z.string(),
      ...(suffix.includes("invoiceId") ? { invoiceId: z.string() } : {}),
      ...(suffix.includes("eventId") ? { eventId: z.string() } : {}),
    }) },
    responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
  });
}

for (const operation of [
  { suffix: "repair", schema: repairAccountingSchema, status: 200, summary: "Repair reviewed ledger projections", description: "Requires an audit reason and the current inspection fingerprint. A stale inspection returns 409. Missing evidence is never invented." },
  { suffix: "retry", schema: retryAccountingSchema, status: 200, summary: "Retry accounting for a company-owned run", description: "Retries accounting only. Provider work is never re-executed; incomplete evidence remains pending." },
  { suffix: "provider-costs/import", schema: importProviderCostsSchema, status: 200, summary: "Import a scoped provider cost report", description: "Reads up to 31 completed UTC days from OpenAI or Anthropic with a company admin credential. Requires explicit provider account and project/workspace identifiers. All pages validate before writing. Reimports append only the difference; run costs are not repriced. Report totals remain separate from invoices." },
  { suffix: "invoices", schema: importBillingInvoiceSchema, status: 201, summary: "Import normalized invoice evidence", description: "Idempotent by company, biller, and external invoice ID. Conflicting reuse returns 409. Import atomically creates finance timeline events and does not reprice run costs." },
  { suffix: "events/{eventId}/adjustments", schema: adjustCostSchema, status: 201, summary: "Apply a reviewed cost correction", description: "Requires the expected exact cents, an idempotency key, reason, and pricing evidence. Original amounts and pricing revisions remain in history. Stale reviews return 409; ambiguous or contradictory invoice evidence returns 422." },
] as const) {
  registry.registerPath({
    method: "post", path: `/api/companies/{companyId}/accounting/${operation.suffix}`, tags: ["costs"],
    summary: operation.summary, description: `${operation.description} Company-scoped board write access is required; viewers and agents cannot mutate accounting.`,
    request: { params: z.object({ companyId: z.string(), ...(operation.suffix.includes("eventId") ? { eventId: z.string() } : {}) }), body: jsonBody(operation.schema) },
    responses: { [operation.status]: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
  });
}

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budgets/policies",
  tags: ["costs"],
  summary: "Create or update a budget policy",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(upsertBudgetPolicySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budget-incidents/{incidentId}/resolve",
  tags: ["costs"],
  summary: "Resolve a budget incident",
  request: {
    params: z.object({ companyId: z.string(), incidentId: z.string() }),
    body: jsonBody(resolveBudgetIncidentSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/budgets/overview",
  tags: ["costs"],
  summary: "Get budget overview",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/budgets",
  tags: ["costs"],
  summary: "Update company budget",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateBudgetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{agentId}/budgets",
  tags: ["costs"],
  summary: "Update agent budget",
  request: {
    params: z.object({ agentId: z.string() }),
    body: jsonBody(updateBudgetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Activity ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/activity",
  tags: ["activity"],
  summary: "List company activity",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/audit/agent-actions",
  tags: ["activity"],
  summary: "List agent action audit entries",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      agentId: z.string().guid().optional(),
      responsibleUserId: z.string().min(1).optional(),
      runId: z.string().guid().optional(),
      entityType: z.string().min(1).optional(),
      entityId: z.string().min(1).optional(),
      action: z.string().min(1).optional(),
      actorType: z.enum(["agent", "user", "system", "plugin"]).optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      cursor: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/audit/agent-actions.csv",
  tags: ["activity"],
  summary: "Export agent action audit entries as CSV",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      agentId: z.string().guid().optional(),
      responsibleUserId: z.string().min(1).optional(),
      runId: z.string().guid().optional(),
      entityType: z.string().min(1).optional(),
      entityId: z.string().min(1).optional(),
      action: z.string().min(1).optional(),
      actorType: z.enum(["agent", "user", "system", "plugin"]).optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      cursor: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  responses: {
    200: {
      description: "Agent action audit export",
      content: { "text/csv": { schema: z.string() } },
    },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/activity",
  tags: ["activity"],
  summary: "Create an activity entry",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        actorType: z.enum(["agent", "user", "system", "plugin"]).optional(),
        actorId: z.string().min(1),
        action: z.string().min(1),
        entityType: z.string().min(1),
        entityId: z.string().min(1),
        agentId: z.string().guid().optional().nullable(),
        details: z.record(z.string(), z.unknown()).optional().nullable(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/activity",
  tags: ["activity"],
  summary: "List activity for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/runs",
  tags: ["activity"],
  summary: "List runs for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/issues",
  tags: ["activity"],
  summary: "List issues for a heartbeat run",
  request: { params: z.object({ runId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Dashboard ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/dashboard",
  tags: ["dashboard"],
  summary: "Get dashboard data",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/recovery-observability",
  tags: ["dashboard"],
  summary: "Get recovery observability report",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      weeks: z.string().optional(),
      threshold: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Sidebar ─────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/sidebar-badges",
  tags: ["sidebar"],
  summary: "Get sidebar badge counts",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/attention",
  tags: ["inbox"],
  summary: "List decision-only attention feed items",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      includeDismissed: z.enum(["true", "false"]).optional(),
      archived: z.enum(["true", "false"]).optional(),
      all: z.enum(["true", "false"]).optional(),
      activitySince: z.string().datetime().optional(),
      activityUntil: z.string().datetime().optional(),
      queue: z.string().min(1).optional(),
      sort: z.enum(["activity", "decide"]).optional(),
      cursor: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

// ─── Decisions ──────────────────────────────────────────────────────────────

// Decision queues and triage

const decisionQueueSeedRuleSchema = z
  .object({
    key: z.string(),
    description: z.string(),
    signal: z.enum([
      "issue_has_pull_request_work_product",
      "plan_document_confirmation",
      "ask_user_questions",
    ]),
  })
  .strict();

const decisionQueueSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    key: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    createdByType: z.enum(["agent", "user", "system"]),
    createdByAgentId: z.string().nullable(),
    createdByUserId: z.string().nullable(),
    createdByRunId: z.string().nullable(),
    retentionDays: z.number().int().nullable(),
    seedRules: z.array(decisionQueueSeedRuleSchema),
    seedRulesEnabled: z.boolean(),
    itemCount: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const decisionQueueItemSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    queueId: z.string(),
    sourceKind: decisionAttentionSourceKindSchema,
    sourceId: z.string(),
    addedByType: z.enum(["agent", "user", "system"]),
    addedByAgentId: z.string().nullable(),
    addedByUserId: z.string().nullable(),
    addedByRunId: z.string().nullable(),
    responsibleUserId: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

const decisionTriageSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    sourceKind: decisionAttentionSourceKindSchema,
    sourceId: z.string(),
    decideBy: z.string().nullable(),
    snoozedUntil: z.string().datetime().nullable(),
    setByType: z.enum(["agent", "user"]),
    setByAgentId: z.string().nullable(),
    setByUserId: z.string().nullable(),
    setByRunId: z.string().nullable(),
    responsibleUserId: z.string().nullable(),
    version: z.number().int().positive(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const decisionRetentionSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    sourceKind: decisionAttentionSourceKindSchema,
    sourceId: z.string(),
    sourceActivityAt: z.string().datetime(),
    keep: z.boolean(),
    archivedAt: z.string().datetime().nullable(),
    archivedReason: z.string().nullable(),
    archivedByType: z.enum(["agent", "user", "system"]).nullable(),
    archivedByAgentId: z.string().nullable(),
    archivedByUserId: z.string().nullable(),
    archivedByRunId: z.string().nullable(),
    version: z.number().int().positive(),
    archiveVersion: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-queue-seed-rules",
  tags: ["decision-queues"],
  summary: "List built-in decision queue seed rules",
  responses: {
    200: r.ok(z.array(decisionQueueSeedRuleSchema)),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-queues",
  tags: ["decision-queues"],
  summary: "List decision queues",
  responses: {
    200: r.ok(z.array(decisionQueueSchema)),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-queues",
  tags: ["decision-queues"],
  summary: "Create a decision queue",
  body: createDecisionQueueSchema,
  responses: {
    200: r.ok(decisionQueueSchema),
    201: r.ok(decisionQueueSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/decision-queues/{key}",
  tags: ["decision-queues"],
  summary: "Update a decision queue",
  body: updateDecisionQueueSchema,
  responses: {
    200: r.ok(decisionQueueSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-queues/{key}/items",
  tags: ["decision-queues"],
  summary: "List visible items in a decision queue",
  responses: {
    200: r.ok(z.array(decisionQueueItemSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-queues/{key}/items",
  tags: ["decision-queues"],
  summary: "Add an item to a decision queue",
  body: addDecisionQueueItemSchema,
  responses: {
    200: r.ok(decisionQueueItemSchema),
    201: r.ok(decisionQueueItemSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/decision-queues/{key}/items/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Remove an item from a decision queue",
  body: removeDecisionQueueItemSchema,
  responses: {
    200: r.ok(decisionQueueItemSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-triage/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Get decision triage for an attention source",
  responses: {
    200: r.ok(decisionTriageSchema.nullable()),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/decision-triage/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Set decision triage for an attention source",
  body: updateDecisionTriageSchema,
  responses: {
    200: r.ok(decisionTriageSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/decision-retention/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Set Keep for an attention source",
  body: updateDecisionRetentionSchema,
  responses: {
    200: r.ok(decisionRetentionSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

for (const action of ["archive", "revive"] as const) {
  registerCurrentRoute({
    method: "post",
    path: `/api/companies/{companyId}/decision-retention/{sourceKind}/{sourceId}/${action}`,
    tags: ["decision-queues"],
    summary:
      action === "archive"
        ? "Archive an attention source"
        : "Revive an archived attention source",
    responses: {
      200: r.ok(decisionRetentionSchema),
      400: r.badRequest,
      401: r.unauthorized,
      403: r.forbidden,
      404: r.notFound,
    },
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-archive-proposals",
  tags: ["decisions"],
  summary: "Propose one signed bulk archive decision",
  body: createDecisionArchiveProposalSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

// Decisions

const createDecisionBodySchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    body: z.string().max(100_000),
    ruleKey: z.string().trim().max(240).nullable().optional(),
    options: decisionOptionsSchema,
    inputs: decisionInputsSchema.nullable().optional(),
    expiresAt: z.string().datetime().optional(),
    idempotencyKey: z.string().trim().min(1).max(500).nullable().optional(),
    continuationPolicy: z.enum(["none", "wake_origin_agent"]).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decisions",
  tags: ["decisions"],
  summary: "Propose a decision",
  body: createDecisionBodySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-bundles",
  tags: ["decisions"],
  summary: "Propose a decision bundle",
  body: z
    .object({
      title: z.string().trim().min(1).max(500),
      summary: z.string().max(100_000),
      decisions: z.array(createDecisionBodySchema).min(1).max(50),
    })
    .strict(),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decisions",
  tags: ["decisions"],
  summary: "List decisions",
  query: z.object({
    status: z.enum(["open", "decided", "expired", "cancelled"]).optional(),
    bundleId: z.string().guid().optional(),
    targetIssueId: z.string().guid().optional(),
    originAgentId: z.string().guid().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
  }),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decisions/stats",
  tags: ["decisions"],
  summary: "Get decision telemetry grouped by rule key",
  query: z.object({
    groupBy: z.literal("ruleKey"),
    originAgentId: z.string().guid().optional(),
    since: z.string().datetime().optional(),
  }),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/decisions/{id}",
  tags: ["decisions"],
  summary: "Get a decision outcome",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/decisions/{id}/decide",
  tags: ["decisions"],
  summary: "Resolve a decision",
  body: z
    .object({
      optionId: z.string().trim().min(1).max(120),
      inputValues: z.record(z.string(), z.string().max(20_000)).optional(),
      idempotencyKey: z.string().trim().min(1).max(500).nullable().optional(),
    })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/decisions/{id}/dismiss",
  tags: ["decisions"],
  summary: "Dismiss a decision",
  body: z
    .object({ reason: z.string().max(20_000).nullable().optional() })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/decisions/{id}/cancel",
  tags: ["decisions"],
  summary: "Cancel a decision",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

// ─── Decision training ──────────────────────────────────────────────────────

const decisionTrainingSourceKindSchema = z.enum([
  "interaction",
  "approval",
  "execution_decision",
]);

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-training",
  tags: ["decision-training"],
  summary: "Capture a decision training example",
  body: z
    .object({
      sourceKind: decisionTrainingSourceKindSchema,
      sourceId: z.string().guid(),
      issueId: z.string().guid(),
      notes: z.string().max(100_000).default(""),
    })
    .strict(),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-training/preview",
  tags: ["decision-training"],
  summary: "Preview a decision training snapshot",
  body: z
    .object({
      sourceKind: decisionTrainingSourceKindSchema,
      sourceId: z.string().guid(),
      issueId: z.string().guid(),
    })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-training",
  tags: ["decision-training"],
  summary: "List decision training examples",
  query: z.object({
    project: z.string().guid().optional(),
    kind: decisionTrainingSourceKindSchema.optional(),
    author: z.string().optional(),
    q: z.string().max(500).optional(),
  }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-training/export.jsonl",
  tags: ["decision-training"],
  summary: "Export decision training examples as JSONL",
});

registerCurrentRoute({
  method: "get",
  path: "/api/decision-training/{id}",
  tags: ["decision-training"],
  summary: "Get a decision training example",
});

registerCurrentRoute({
  method: "patch",
  path: "/api/decision-training/{id}",
  tags: ["decision-training"],
  summary: "Update decision training notes",
  body: z.object({ notes: z.string().max(100_000) }).strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/decision-training/{id}",
  tags: ["decision-training"],
  summary: "Delete a decision training example",
  responses: {
    204: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Get current user sidebar preferences",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "put",
  path: "/api/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Update current user sidebar preferences",
  request: { body: jsonBody(upsertSidebarOrderPreferenceSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Get sidebar preferences for company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Update sidebar preferences for company",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(upsertSidebarOrderPreferenceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

const primaryAgentPreferenceResponse = z.object({
  companyId: z.string().uuid(),
  userId: z.string(),
  primaryAgentId: z.string().uuid().nullable(),
  initialized: z.boolean(),
});

for (const method of ["get", "put"] as const) {
  registry.registerPath({
    method,
    path: "/api/companies/{companyId}/primary-agent/me",
    tags: ["agents"],
    summary: method === "get" ? "Get my primary agent" : "Set my primary agent",
    description: "Uses the authenticated board user's personal company preference. Active company viewers may manage their own preference. Agent credentials cannot access it. Setting a primary requires a visible, approved, non-terminated agent and rejoins that agent under existing membership rules. A cleared preference retains its initialization state.",
    request: {
      params: z.object({ companyId: z.string().uuid() }),
      ...(method === "put" ? { body: jsonBody(updatePrimaryAgentSchema) } : {}),
    },
    responses: {
      200: r.ok(primaryAgentPreferenceResponse),
      400: r.badRequest,
      401: r.unauthorized,
      403: r.forbidden,
      404: r.notFound,
      ...(method === "put" ? { 422: r.unprocessable } : {}),
    },
  });
}

// ─── Announcements ───────────────────────────────────────────────────────────

const announcementResponseHeaders = {
  "Cache-Control": { schema: { type: "string", enum: ["private, no-store"] } },
};

registry.registerPath({
  method: "get",
  path: "/api/announcements/current",
  tags: ["announcements"],
  summary: "Get the current user's eligible announcement",
  description: "Returns null for dismissed, disabled, unavailable, expired or incompatible content. Dismissals follow the board user across companies within this instance; no-login installations use local-board.",
  responses: {
    200: { ...r.ok(announcementSchema.nullable()), headers: announcementResponseHeaders },
    401: r.unauthorized,
    403: r.forbidden,
    500: r.serverError,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/announcements/{id}/image",
  tags: ["announcements"],
  summary: "Get the current announcement's validated image",
  description: "Proxies only the content-addressed raster asset in the eligible manifest. Arbitrary URLs and asset paths are not accepted.",
  request: { params: z.object({ id: announcementIdSchema }) },
  responses: {
    200: {
      description: "Validated announcement image",
      headers: announcementResponseHeaders,
      content: {
        "image/png": { schema: { type: "string", format: "binary" } },
        "image/jpeg": { schema: { type: "string", format: "binary" } },
        "image/webp": { schema: { type: "string", format: "binary" } },
      },
    },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/announcements/{id}/animation",
  tags: ["announcements"],
  summary: "Get the current announcement's isolated HTML/CSS animation",
  description: "Board-only, validated content-addressed HTML. Scripts, links, forms and embedded resources are rejected; CSP sandbox and resource restrictions also apply to direct visits. Missing or invalid assets return 404 and the card uses its static image.",
  request: { params: z.object({ id: announcementIdSchema }) },
  responses: {
    200: {
      description: "Validated visual HTML/CSS document",
      headers: { ...announcementResponseHeaders, "Content-Security-Policy": { schema: { type: "string" } } },
      content: { "text/html": { schema: { type: "string" } } },
    },
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/announcements/{id}/dismiss",
  tags: ["announcements"],
  summary: "Dismiss an announcement for the current user",
  description: "Idempotently saves a personal preference. The supplied company is validated audit context; viewers may dismiss their own announcement. The first dismissal and its audit entry commit together. IDs from a previously validated feed remain valid for offline retries; unknown IDs return 404 without creating records.",
  request: {
    params: z.object({ id: announcementIdSchema }),
    body: jsonBody(dismissAnnouncementSchema),
  },
  responses: {
    204: { ...r.noContent, headers: announcementResponseHeaders },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    500: r.serverError,
  },
});

// ─── Inbox dismissals ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/inbox-dismissals",
  tags: ["inbox"],
  summary: "List inbox dismissals",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/inbox-dismissals",
  tags: ["inbox"],
  summary: "Create an inbox dismissal or snooze",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        itemKey: z
          .string()
          .trim()
          .min(1)
          .regex(
            /^(approval|join|run|attention):.+$/,
            "Unsupported inbox item key",
          ),
        kind: z.enum(["dismiss", "snooze"]).optional(),
        snoozedUntil: z.string().datetime().optional(),
      }),
    ),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/inbox-dismissals/{itemKey}",
  tags: ["inbox"],
  summary: "Restore an inbox dismissal or snooze",
  request: { params: z.object({ companyId: z.string(), itemKey: z.string() }) },
  responses: { 204: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Instance settings ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/instance/settings",
  tags: ["instance"],
  summary: "Get instance settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/instance/settings",
  tags: ["instance"],
  summary: "Update instance settings",
  request: { body: jsonBody(patchInstanceSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/settings/general",
  tags: ["instance"],
  summary: "Get general instance settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/instance/settings/general",
  tags: ["instance"],
  summary: "Update general instance settings",
  request: { body: jsonBody(patchInstanceGeneralSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/settings/experimental",
  tags: ["instance"],
  summary: "Get experimental instance settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/instance/settings/experimental",
  tags: ["instance"],
  summary: "Update experimental instance settings",
  description: "Requires instance-admin access or a trusted Cloud stack admin. Operator-hidden settings and Cloud-managed feature restrictions still apply. This does not grant access to other instance administration operations.",
  request: { body: jsonBody(patchInstanceExperimentalSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/task-drain",
  tags: ["instance"],
  summary:
    "Get the task-drain status for this process only; quiescent counts in-process work, and a process restart clears it even when the database still holds running rows",
  request: { query: z.object({ ownerId: z.string().uuid().optional(), idleSleepSafety: z.literal("1").optional().describe("Instance admins can request a conservative durable-work report while admission and ingress are held. Unknown or present work must prevent automatic sleep."), scheduledWake: z.enum(["1", "2"]).optional().describe("Cloud control callers may request routine deadlines (1), or routines and issue monitors (2). Cloud must acknowledge a durable alarm and revalidate this report before stopping the instance.") }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/task-drain",
  tags: ["instance"],
  summary:
    "Start a task drain, so new run admission holds until active runs finish",
  request: { body: jsonBody(startTaskDrainRequestSchema) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/instance/task-drain",
  tags: ["instance"],
  summary: "End a task drain and restore run admission",
  request: { query: z.object({ ownerId: z.string().uuid().optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/lifecycle",
  tags: ["instance"],
  summary:
    "Read the Cloud-pinned primary company's lifecycle status and how many other companies are not archived; 404 when the instance is not Cloud-managed",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/lifecycle/unarchive-primary",
  tags: ["instance"],
  summary:
    "Unarchive the Cloud-pinned primary company (idempotent); used by the Cloud control plane while restoring an archived stack",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// ─── Board chat (Conference Room Chat, experimental) ──────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/board/chat/stream",
  tags: ["instance"],
  summary:
    "Stream a board-level chat response (requires enableConferenceRoomChat)",
  request: {
    body: jsonBody(
      z.object({
        companyId: z.string(),
        message: z.string(),
        taskId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

// ─── Access / invites / members ───────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/invites",
  tags: ["access"],
  summary: "List company invites",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/invites",
  tags: ["access"],
  summary: "Create a company invite",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createCompanyInviteSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/join-requests",
  tags: ["access"],
  summary: "List company join requests",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/join-requests/{requestId}/approve",
  tags: ["access"],
  summary: "Approve a company join request",
  request: {
    params: z.object({ companyId: z.string(), requestId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/join-requests/{requestId}/reject",
  tags: ["access"],
  summary: "Reject a company join request",
  request: {
    params: z.object({ companyId: z.string(), requestId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/invites/{inviteId}/revoke",
  tags: ["access"],
  summary: "Revoke an invite",
  request: { params: z.object({ inviteId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}",
  tags: ["access"],
  summary: "Get an invite by token",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/invites/{token}/accept",
  tags: ["access"],
  summary: "Accept an invite and create or replay a join request",
  request: {
    params: z.object({ token: z.string() }),
    body: jsonBody(acceptInviteSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/members",
  tags: ["access"],
  summary: "List company members",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/members/{memberId}",
  tags: ["access"],
  summary: "Update a company member status or role",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(updateCompanyMemberSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/members/{memberId}/role-and-grants",
  tags: ["access"],
  summary: "Update a company member role and explicit grants",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(updateCompanyMemberWithPermissionsSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/members/{memberId}/archive",
  tags: ["access"],
  summary: "Archive a company member",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(archiveCompanyMemberSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/members/{memberId}/permissions",
  tags: ["access"],
  summary: "Update explicit company member permissions",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(updateMemberPermissionsSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/user-directory",
  tags: ["access"],
  summary: "Get company user directory",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/cli-auth/me",
  tags: ["access"],
  summary: "Get current CLI auth session",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/openclaw/invite-prompt",
  tags: ["access"],
  summary: "Create an OpenClaw invite prompt bundle",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createOpenClawInvitePromptSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/challenges",
  tags: ["access"],
  summary: "Create a CLI auth challenge",
  request: { body: jsonBody(createCliAuthChallengeSchema) },
  responses: { 200: r.ok(), 400: r.badRequest },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/challenges/{id}/approve",
  tags: ["access"],
  summary: "Approve a CLI auth challenge",
  request: {
    params: z.object({ id: cliAuthChallengeIdParamSchema }),
    body: jsonBody(resolveCliAuthChallengeSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/challenges/{id}/cancel",
  tags: ["access"],
  summary: "Cancel a CLI auth challenge",
  request: {
    params: z.object({ id: cliAuthChallengeIdParamSchema }),
    body: jsonBody(resolveCliAuthChallengeSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/revoke-current",
  tags: ["access"],
  summary: "Revoke current CLI auth session",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/skills/available",
  tags: ["access"],
  summary: "List available skills",
  responses: { 200: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/skills/index",
  tags: ["access"],
  summary: "Get skills index",
  responses: { 200: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/skills/{skillName}",
  tags: ["access"],
  summary: "Get a skill by name",
  request: { params: z.object({ skillName: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/join-requests/{requestId}/claim-api-key",
  tags: ["access"],
  summary: "Claim the initial API key for an approved agent join request",
  request: {
    params: z.object({ requestId: z.string() }),
    body: jsonBody(claimJoinRequestApiKeySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/admin/users",
  tags: ["admin"],
  summary: "List all users (admin)",
  description:
    "Instance admins and the local board list every user. Fork: a board user who is an active owner or admin of " +
    "at least one company gets a read-only copy limited to the people who share an active company with them; " +
    "`activeCompanyMembershipCount` then counts only those companies. Everyone else gets 403.",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

// ─── Auth / profile ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/auth/get-session",
  tags: ["auth"],
  summary: "Get current session",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/profile",
  tags: ["auth"],
  summary: "Get current user profile",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/auth/profile",
  tags: ["auth"],
  summary: "Update current user profile",
  request: { body: jsonBody(updateCurrentUserProfileSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/users/{userSlug}/profile",
  tags: ["auth"],
  summary: "Get a user profile within a company",
  request: {
    params: z.object({ companyId: z.string(), userSlug: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/managed-agent-profiles",
  tags: ["agents"],
  summary: "List Claude Managed Agent profiles for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/managed-agent-profiles",
  tags: ["agents"],
  summary: "Create or operator-attest a Claude Managed Agent profile",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        profileKey: z.string(),
        displayName: z.string(),
        anthropicAgentId: z.string(),
        agentVersion: z.string(),
        environmentId: z.string(),
        defaultModel: z.literal("claude-sonnet-5").optional(),
        defaultMaxListCostUsd: z.number().positive().optional(),
        apiKeySecretId: z.string(),
        enabled: z.boolean().optional(),
        retentionAcknowledged: z.boolean().optional(),
        qualification: z
          .object({
            probedAt: z.string().datetime(),
            betaVersion: z.literal("managed-agents-2026-04-01"),
            environmentPolicy: z.literal("limited_no_hosts_no_packages"),
            agentCapabilities: z.literal(
              "no_tools_no_mcp_no_skills_no_multiagent",
            ),
          })
          .strict()
          .optional(),
      }),
    ),
  },
  responses: {
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/remote-agent-profiles",
  tags: ["agents"],
  summary: "List remote AgentCore profiles for a company",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      service: z.literal("aws_bedrock_agentcore_harness").optional(),
    }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/remote-agent-profiles",
  tags: ["agents"],
  summary: "Create or operator-attest a remote AgentCore profile",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        profileKey: z.string(),
        displayName: z.string(),
        service: z.literal("aws_bedrock_agentcore_harness"),
        configuration: z.record(z.string(), z.unknown()),
        enabled: z.boolean().optional(),
        retentionAcknowledged: z.boolean().optional(),
        qualification: z
          .object({ suite: z.literal("aws-agentcore-harness-context-v2") })
          .strict()
          .optional(),
      }),
    ),
  },
  responses: {
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

// ─── Heartbeat runs ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/heartbeat-runs",
  tags: ["runs"],
  summary: "List heartbeat runs for a company",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      agentId: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(1000).default(200),
      summary: z.enum(["true", "false", "1", "0"]).optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/provider-traces",
  tags: ["runs"],
  summary: "List provider trace metadata for selected runs",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/live-runs",
  tags: ["runs"],
  summary: "List live runs for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/live-runs",
  tags: ["runs"],
  summary: "List live runs for an issue",
  request: { params: z.object({ issueId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/execution",
  tags: ["runs"],
  summary: "Get the current issue execution and permitted recovery actions",
  request: { params: z.object({ issueId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/active-run",
  tags: ["runs"],
  summary: "Get active run for an issue",
  request: { params: z.object({ issueId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}",
  tags: ["runs"],
  summary: "Get a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/cancel",
  tags: ["runs"],
  summary: "Cancel a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/provider-trace",
  tags: ["runs"],
  summary: "Inspect a redacted provider trace",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/provider-trace/reproject-workspace-diffs",
  tags: ["runs"],
  summary: "Reproject retained Codex workspace diffs into run events",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/provider-trace/frames/{frameId}/reveal",
  tags: ["runs"],
  summary: "Reveal one exact provider trace frame",
  request: {
    params: z.object({
      runId: heartbeatRunIdParamSchema,
      frameId: z.coerce.number().int().positive(),
    }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/provider-trace/download",
  tags: ["runs"],
  summary: "Download an exact provider trace as NDJSON",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/heartbeat-runs/{runId}/provider-trace",
  tags: ["runs"],
  summary: "Permanently delete a provider trace",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/queued-comments",
  tags: ["issues"],
  summary: "List queued comments for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/issues/{id}/queued-comments/{commentId}",
  tags: ["issues"],
  summary: "Edit a queued issue comment",
  request: {
    params: z.object({ id: z.string(), commentId: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        body: z.string().min(1).max(200_000),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/queued-comments/order",
  tags: ["issues"],
  summary: "Reorder queued issue comments",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        orderedCommentIds: z.array(z.string().min(1)).max(500),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/queued-comments/{commentId}",
  tags: ["issues"],
  summary: "Delete a queued issue comment",
  request: {
    params: z.object({ id: z.string(), commentId: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/queued-comments/interrupt",
  tags: ["issues"],
  summary: "Interrupt the active legacy run and continue its queued comments",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        targetRunId: z.string().min(1),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/queued-comments/{commentId}/steer",
  tags: ["issues"],
  summary: "Steer a queued issue comment into the active native run",
  request: {
    params: z.object({ id: z.string(), commentId: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        targetRunId: z.string().min(1),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/runtime-requests/{requestId}/resolve",
  tags: ["runs"],
  summary: "Resolve a pending Paperclip runner runtime request",
  request: {
    params: z.object({ runId: heartbeatRunIdParamSchema, requestId: z.string() }),
    body: jsonBody(
      z.object({
        turnId: z.string().min(1).max(160),
        requestKind: z.enum([
          "command_approval",
          "file_approval",
          "permission_approval",
          "user_input",
          "elicitation",
        ]),
        resolution: z.union([
          z.object({
            action: z.enum([
              "accept",
              "accept_for_session",
              "decline",
              "cancel",
            ]),
          }),
          z.object({
            action: z.literal("submit"),
            answers: z.record(
              z.string(),
              z.object({ answers: z.array(z.string()) }),
            ),
          }),
          z.object({
            action: z.literal("submit"),
            content: z.record(z.string(), z.unknown()),
          }),
        ]),
      }),
    ),
  },
  responses: {
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/watchdog-decisions",
  tags: ["runs"],
  summary: "Submit watchdog decisions for a run",
  request: {
    params: z.object({ runId: heartbeatRunIdParamSchema }),
    body: jsonBody(
      z.object({
        decision: z.enum(["snooze", "continue", "dismissed_false_positive"]),
        evaluationIssueId: z.string().optional().nullable(),
        reason: z.string().optional().nullable(),
        snoozedUntil: z.string().datetime().optional().nullable(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/events",
  tags: ["runs"],
  summary: "Get events for a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/log",
  tags: ["runs"],
  summary: "Get log for a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/workspace-operations",
  tags: ["runs"],
  summary: "List workspace operations for a run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/workspace-operations/{operationId}/log",
  tags: ["runs"],
  summary: "Get log for a workspace operation",
  request: { params: z.object({ operationId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Agent runs & heartbeat ───────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/approve",
  tags: ["agents"],
  summary: "Approve a pending agent action",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/heartbeat/invoke",
  tags: ["agents"],
  summary: "Invoke agent heartbeat",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/claude-login",
  tags: ["agents"],
  summary: "Trigger Claude login for agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// Company-and-environment Claude setup-token login session routes. The owner
// user starts one session for one adapter in one environment. The scope carries
// no agent id, so a hire flow with no agent still starts one session. The owner
// reads the login prompt, submits the browser code from the browser, and reads
// the completion claim. The prompt, code, and completion responses require a
// confidential transport; the guard returns 403 when the transport is not
// confidential. No response carries a token; the completion returns the
// non-secret `storedSessionId` claim.
//
// The stored-token status read returns only the secret id and the latest version
// of the owner value; it returns no token. The server derives the owner from the
// authenticated actor. A missing or a foreign value returns the same fixed 404,
// so the read discloses no existence distinction. The response is `no-store`.
registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/claude-oauth-token-status",
  tags: ["companies"],
  summary:
    "Read the stored Claude OAuth token status for the authenticated owner",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(claudeOAuthTokenStatusResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions",
  tags: ["companies"],
  summary: "Start a company-and-environment Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(startClaudeSetupTokenSessionRequestSchema),
  },
  responses: {
    201: r.ok(claudeSetupTokenSessionOwnerResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    503: r.serverError,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/setup-token-login-sessions/active",
  tags: ["companies"],
  summary: "Read the caller's active Claude setup-token login session",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(claudeSetupTokenSessionOwnerResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}",
  tags: ["companies"],
  summary: "Read the status of a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(claudeSetupTokenSessionResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/prompt",
  tags: ["companies"],
  summary: "Read the login prompt for a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(claudeSetupTokenSessionPromptSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/code",
  tags: ["companies"],
  summary: "Submit the browser code for a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
    body: jsonBody(submitBrowserCodeRequestSchema),
  },
  responses: {
    200: r.ok(claudeSetupTokenSessionResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/completion",
  tags: ["companies"],
  summary: "Read the completion claim of a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(claudeSetupTokenCompletionResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/cancel",
  tags: ["companies"],
  summary: "Cancel a Claude setup-token login session",
  // The 404 is reserved for the pre-scope non-member gate. The company-access
  // gate runs before the cancel logic and returns a fixed 404 for a non-member.
  // Cancel itself is idempotent and stays uniform: a same-company owner-scoped
  // missing, terminal, or foreign session id all return 200. So the route never
  // confirms a session exists for the owner.
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Issue interactions & tree ───────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/interactions",
  tags: ["issues"],
  summary: "List issue thread interactions",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions",
  tags: ["issues"],
  summary: "Create an issue thread interaction",
  description:
    "Resolver policy defaults to canonical `anyone` for every interaction kind. `not_creator` and `human_only` are opt-in restrictions; deprecated `board_or_agents` and `board_only` inputs are accepted as compatibility aliases.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    // Fork (departments): agent questions for people carry a decision category and a short card.
    422: upstreamCodedError(
      "Unprocessable. `decision_card_invalid`: in a company with rooms, a question an agent asks people needs " +
        "`decisionCategory` and a short `decisionCard` (question, what, why, ifYes, ifNo; design and creative cards " +
        "list the task's picture or video in `media`); `details.problems` lists every fix. Other refusals carry " +
        "their own codes.",
      ["decision_card_invalid", z.object({ code: z.literal("decision_card_invalid"), problems: z.array(z.string()) })],
    ),
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/resolve-from-comment",
  tags: ["issues"],
  summary: "Record a user's conversational confirmation answer",
  description: "An eligible active agent run resolves a confirmation on its own task using the latest user comment. Resolver permissions, target staleness and conversation reset boundaries remain enforced. Matching retries are idempotent. No new wake is scheduled.",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(resolveConfirmationFromCommentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound,
    409: { description: "Stale or conflicting decision" }, 422: { description: "Invalid answer evidence or selection" } },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/accept",
  tags: ["issues"],
  summary: "Accept an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(acceptIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/reject",
  tags: ["issues"],
  summary: "Reject an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(rejectIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    // Fork (design fix): a design version card is rejected with a reason.
    422: upstreamCodedError(
      "Unprocessable. `design_reject_reason_required`: the card decides a version of a design piece and `reason` is " +
        "blank (also for cards made before their payload said so). A card whose payload has `rejectRequiresReason` " +
        "answers 422 without a code for a blank reason. Other refusals carry their own codes.",
      ["design_reject_reason_required", z.object({ code: z.literal("design_reject_reason_required"), params: z.object({ interactionId: z.string() }) })],
    ),
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/respond",
  tags: ["issues"],
  summary: "Answer questions on an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(respondIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/verdicts",
  tags: ["issues"],
  summary: "Submit item verdicts on an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(submitIssueThreadInteractionVerdictsSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/withdraw",
  tags: ["issues"],
  summary: "Withdraw a pending issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(withdrawIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/children",
  tags: ["issues"],
  summary: "Create child issues",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createChildIssueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/admin/force-release",
  tags: ["issues"],
  summary: "Force-release an issue (admin)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree-control/state",
  tags: ["issues"],
  summary: "Get issue tree control state",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/tree-control/preview",
  tags: ["issues"],
  summary: "Preview issue tree control changes",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(previewIssueTreeControlSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree-holds",
  tags: ["issues"],
  summary: "List issue tree holds",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/tree-holds",
  tags: ["issues"],
  summary: "Create an issue tree hold",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createIssueTreeHoldSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree-holds/{holdId}",
  tags: ["issues"],
  summary: "Get an issue tree hold",
  request: { params: z.object({ id: z.string(), holdId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/tree-holds/{holdId}/release",
  tags: ["issues"],
  summary: "Release an issue tree hold",
  request: {
    params: z.object({ id: z.string(), holdId: z.string() }),
    body: jsonBody(releaseIssueTreeHoldSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Attachments ──────────────────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/issues/{issueId}/attachments",
  tags: ["assets"],
  summary: "Upload an attachment to an issue",
  request: { params: z.object({ companyId: z.string(), issueId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/attachments/{attachmentId}/content",
  tags: ["assets"],
  summary: "Download attachment content",
  request: { params: z.object({ attachmentId: z.string() }) },
  responses: {
    200: { description: "File content" },
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/attachments/{attachmentId}",
  tags: ["assets"],
  summary: "Delete an attachment",
  request: { params: z.object({ attachmentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Assets ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/assets/images",
  tags: ["assets"],
  summary: "Upload an image asset",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/logo",
  tags: ["assets"],
  summary: "Upload company logo",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/onboarding-seed",
  tags: ["companies"],
  summary: "Apply the onboarding seed Paperclip Cloud collected at signup",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/assets/{assetId}/content",
  tags: ["assets"],
  summary: "Download asset content",
  request: { params: z.object({ assetId: z.string() }) },
  responses: {
    200: { description: "File content" },
    401: r.unauthorized,
    404: r.notFound,
  },
});

// ─── Company skills ───────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills",
  tags: ["skills"],
  summary: "List skills for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}",
  tags: ["skills"],
  summary: "Get a company skill",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/update-status",
  tags: ["skills"],
  summary: "Get skill update status",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/files",
  tags: ["skills"],
  summary: "List skill files",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/rename",
  tags: ["skills"],
  summary: "Rename a managed company skill",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillRenameSchema),
  },
  responses: {
    200: r.ok(companySkillRenameResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills",
  tags: ["skills"],
  summary: "Create a company skill",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillCreateSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/skills/{skillId}/files",
  tags: ["skills"],
  summary: "Update a skill file (optional expectedVersionId and idempotencyKey guard agent retries)",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillFileUpdateSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 409: r.conflict },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}/files",
  tags: ["skills"],
  summary: "Delete a skill file or folder",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillFileDeleteSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs",
  tags: ["skills"],
  summary: "List skill test inputs",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs",
  tags: ["skills"],
  summary: "Create a skill test input",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillTestInputCreateSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs/{inputId}",
  tags: ["skills"],
  summary: "Update a skill test input",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      inputId: z.string(),
    }),
    body: jsonBody(companySkillTestInputUpdateSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs/{inputId}",
  tags: ["skills"],
  summary: "Delete a skill test input",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      inputId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skill-test-run-templates",
  tags: ["skills"],
  summary: "List skill test-run templates",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skill-test-run-templates",
  tags: ["skills"],
  summary: "Create a skill test-run template",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillTestRunTemplateCreateSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/skill-test-run-templates/{templateId}",
  tags: ["skills"],
  summary: "Update a skill test-run template",
  request: {
    params: z.object({ companyId: z.string(), templateId: z.string() }),
    body: jsonBody(companySkillTestRunTemplateUpdateSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skill-test-run-templates/{templateId}",
  tags: ["skills"],
  summary: "Delete a skill test-run template",
  request: {
    params: z.object({ companyId: z.string(), templateId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs",
  tags: ["skills"],
  summary: "List skill test runs",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    query: companySkillTestRunListQuerySchema,
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs/{runId}",
  tags: ["skills"],
  summary: "Get a skill test run",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      runId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs",
  tags: ["skills"],
  summary: "Create a skill test run",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillTestRunCreateSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs/{runId}/cancel",
  tags: ["skills"],
  summary: "Cancel a skill test run",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      runId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs/{runId}",
  tags: ["skills"],
  summary: "Delete a skill test run",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      runId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/import",
  tags: ["skills"],
  summary: "Import a skill",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillImportSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/browse-project",
  tags: ["skills"],
  summary: "Browse a project workspace for skills",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillProjectBrowseRequestSchema),
  },
  responses: {
    200: r.ok(companySkillProjectBrowseResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/scan-projects",
  tags: ["skills"],
  summary: "Scan project for skills",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillProjectScanRequestSchema),
  },
  responses: {
    200: r.ok(companySkillProjectScanResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/install-update",
  tags: ["skills"],
  summary: "Install a skill update",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}",
  tags: ["skills"],
  summary: "Delete a company skill",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skill-policy",
  tags: ["skills"],
  summary: "Get the effective company skill policy",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/skill-policy",
  tags: ["skills"],
  summary: "Replace the company skill policy",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(replaceSkillPolicySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skill-policy",
  tags: ["skills"],
  summary: "Reset the company skill policy to the open default",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skill-policy/evaluate",
  tags: ["skills"],
  summary: "Evaluate a company skill policy decision",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(evaluateSkillPolicySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/users/me/inbox-agent-policy",
  tags: ["companies"],
  summary: "Get the current user's inbox agent policy",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/users/me/inbox-agent-policy",
  tags: ["companies"],
  summary: "Update the current user's inbox agent policy",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateInboxAgentPolicySchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/users/{userId}/inbox-agent-policy",
  tags: ["companies"],
  summary: "Get a company user's inbox agent policy",
  request: { params: z.object({ companyId: z.string(), userId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/users/{userId}/inbox-agent-policy",
  tags: ["companies"],
  summary: "Update a company user's inbox agent policy",
  request: {
    params: z.object({ companyId: z.string(), userId: z.string() }),
    body: jsonBody(updateInboxAgentPolicySchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

// ─── Execution workspaces ─────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/execution-workspaces",
  tags: ["execution-workspaces"],
  summary: "List execution workspaces for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/workspace-overview",
  tags: ["execution-workspaces"],
  summary: "List bounded execution workspace overview rows for a company",
  request: {
    params: z.object({ companyId: z.string() }),
    query: workspaceOverviewQuerySchema,
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/execution-workspaces/{id}",
  tags: ["execution-workspaces"],
  summary: "Get an execution workspace",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/execution-workspaces/{id}/close-readiness",
  tags: ["execution-workspaces"],
  summary: "Check close-readiness of a workspace",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/execution-workspaces/{id}/workspace-operations",
  tags: ["execution-workspaces"],
  summary: "List workspace operations",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/execution-workspaces/{id}",
  tags: ["execution-workspaces"],
  summary: "Update an execution workspace",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateExecutionWorkspaceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/reconcile-branch",
  tags: ["execution-workspaces"],
  summary: "Reconcile an execution workspace branch record",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(reconcileExecutionWorkspaceBranchSchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/login-handoff",
  tags: ["execution-workspaces"],
  summary: "Issue a single-use workspace login handoff",
  description:
    "Mints a short-lived, single-use ticket the isolated workspace exchanges for its own " +
    "instance-scoped session, so opening a managed workspace does not depend on a cloned " +
    "password. Board actors only. The response `url` must be navigated to, not stored: the " +
    "workspace answers it with a redirect so the ticket never enters browser history. A refusal " +
    "carries a machine `reason` and, where the control plane probed it, the workspace's own " +
    "readiness.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      z.object({
        next: z
          .string()
          .optional()
          .describe(
            "Same-origin path to land on; anything else collapses to `/`.",
          ),
      }),
    ),
  },
  responses: {
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    501: r.serverError,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/runtime-services/{action}",
  tags: ["execution-workspaces"],
  summary: "Control a runtime service in a workspace",
  request: {
    params: z.object({ id: z.string(), action: z.string() }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/runtime-commands/{action}",
  tags: ["execution-workspaces"],
  summary: "Run a runtime command in a workspace",
  request: {
    params: z.object({ id: z.string(), action: z.string() }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Environments ─────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/environments",
  tags: ["environments"],
  summary: "List environments for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/environments/capabilities",
  tags: ["environments"],
  summary: "Get environment capabilities",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/environments",
  tags: ["environments"],
  summary: "Create an environment",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createEnvironmentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}",
  tags: ["environments"],
  summary: "Get an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}/delete-blast-radius",
  tags: ["environments"],
  summary: "Get environment delete blast radius",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}/secret-refs",
  tags: ["environments"],
  summary:
    "Describe an environment's config secret refs (name, status, owning company — never values)",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}/leases",
  tags: ["environments"],
  summary: "List leases for an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/environment-leases/{leaseId}",
  tags: ["environments"],
  summary: "Get an environment lease",
  request: { params: z.object({ leaseId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/environments/{id}",
  tags: ["environments"],
  summary: "Update an environment",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateEnvironmentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/environments/{id}",
  tags: ["environments"],
  summary: "Delete an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{id}/probe",
  tags: ["environments"],
  summary: "Probe an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/environments/probe-config",
  tags: ["environments"],
  summary: "Probe environment config",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(probeEnvironmentConfigSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{environmentId}/custom-image-template",
  tags: ["environments"],
  summary:
    "Get the active customImage template and setup status for an environment",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
  },
  responses: {
    200: r.ok(environmentCustomImageOverviewSchema),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{environmentId}/custom-image-setup-sessions",
  tags: ["environments"],
  summary: "Start an interactive environment customImage setup session",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
    body: jsonBody(startEnvironmentCustomImageSetupSessionSchema),
  },
  responses: {
    201: r.ok(environmentCustomImageSetupSessionResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}",
  tags: ["environments"],
  summary: "Get and refresh an environment customImage setup session",
  request: { params: z.object({ sessionId: z.string() }) },
  responses: {
    200: r.ok(environmentCustomImageSetupSessionResultSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}/terminal-session-token",
  tags: ["environments"],
  summary:
    "Mint a short-lived terminal websocket token for a customImage SSH setup session",
  request: {
    params: z.object({ sessionId: z.string() }),
    body: jsonBody(createEnvironmentCustomImageTerminalSessionTokenSchema),
  },
  responses: {
    201: r.ok(environmentCustomImageTerminalSessionTokenSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}/finish",
  tags: ["environments"],
  summary: "Capture and promote an environment customImage setup session",
  request: {
    params: z.object({ sessionId: z.string() }),
    body: jsonBody(finishEnvironmentCustomImageSetupSessionSchema),
  },
  responses: {
    200: r.ok(environmentCustomImageSetupSessionFinishResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}/cancel",
  tags: ["environments"],
  summary: "Cancel an environment customImage setup session",
  request: {
    params: z.object({ sessionId: z.string() }),
    body: jsonBody(cancelEnvironmentCustomImageSetupSessionSchema),
  },
  responses: {
    200: r.ok(environmentCustomImageSetupSessionSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{environmentId}/custom-image-template/rollback",
  tags: ["environments"],
  summary:
    "Roll back an environment customImage template to the previous captured template",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
  },
  responses: {
    200: r.ok(environmentCustomImageTemplateRollbackResultSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{environmentId}/custom-image-template/relink",
  tags: ["environments"],
  summary:
    "Relink a detached environment customImage template to the current config",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
    body: jsonBody(relinkEnvironmentCustomImageTemplateSchema),
  },
  responses: {
    200: r.ok(environmentCustomImageTemplateRelinkResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/environments/{environmentId}/custom-image-template",
  tags: ["environments"],
  summary: "Disable the active environment customImage template",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: disableEnvironmentCustomImageTemplateQuerySchema,
  },
  responses: {
    200: r.ok(environmentCustomImageTemplateSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Adapters (full) ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/adapters",
  tags: ["adapters"],
  summary: "List all adapters",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/adapters/install",
  tags: ["adapters"],
  summary: "Install an adapter",
  request: {
    body: jsonBody(
      z.object({
        packageName: z.string(),
        isLocalPath: z.boolean().optional(),
        version: z.string().optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/adapters/{type}",
  tags: ["adapters"],
  summary: "Enable or disable an adapter",
  request: {
    params: z.object({ type: z.string() }),
    body: jsonBody(z.object({ disabled: z.boolean() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/adapters/{type}/override",
  tags: ["adapters"],
  summary: "Pause or resume an adapter's override of a builtin",
  request: {
    params: z.object({ type: z.string() }),
    body: jsonBody(z.object({ paused: z.boolean() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/adapters/{type}",
  tags: ["adapters"],
  summary: "Delete an adapter",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/adapters/{type}/reload",
  tags: ["adapters"],
  summary: "Reload an adapter",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/adapters/{type}/reinstall",
  tags: ["adapters"],
  summary: "Reinstall an adapter",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/adapters/{type}/config-schema",
  tags: ["adapters"],
  summary: "Get adapter config schema",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Plugins ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/plugins",
  tags: ["plugins"],
  summary: "List installed plugins",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/examples",
  tags: ["plugins"],
  summary: "List example plugins",
  responses: { 200: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/ui-contributions",
  tags: ["plugins"],
  summary: "List plugin UI contributions",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/tools",
  tags: ["plugins"],
  summary: "List plugin tools",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/tools/execute",
  tags: ["plugins"],
  summary: "Execute a plugin tool",
  request: {
    body: jsonBody(
      z.object({
        tool: z.string(),
        parameters: z.record(z.string(), z.unknown()).optional(),
        runContext: z.object({
          agentId: z.string(),
          runId: z.string(),
          companyId: z.string(),
          projectId: z.string(),
        }),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/install",
  tags: ["plugins"],
  summary: "Install a plugin",
  request: {
    body: jsonBody(
      z.object({
        packageName: z.string(),
        version: z.string().optional(),
        isLocalPath: z.boolean().optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}",
  tags: ["plugins"],
  summary: "Get a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/plugins/{pluginId}",
  tags: ["plugins"],
  summary: "Delete a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/enable",
  tags: ["plugins"],
  summary: "Enable a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/disable",
  tags: ["plugins"],
  summary: "Disable a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/health",
  tags: ["plugins"],
  summary: "Get plugin health",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/logs",
  tags: ["plugins"],
  summary: "Get plugin logs",
  description:
    "Instance admins and the local board read every row. Fork: other board users read only rows of the companies " +
    "they are an active member of; rows without a company are left out.",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/upgrade",
  tags: ["plugins"],
  summary: "Upgrade a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/config",
  tags: ["plugins"],
  summary: "Get company-scoped plugin config",
  request: {
    params: z.object({ pluginId: z.string() }),
    query: z.object({ companyId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/config",
  tags: ["plugins"],
  summary: "Set company-scoped plugin config",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string(),
        configJson: z.record(z.string(), z.unknown()),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/config/test",
  tags: ["plugins"],
  summary: "Test company-scoped plugin config",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string(),
        configJson: z.record(z.string(), z.unknown()),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/jobs",
  tags: ["plugins"],
  summary: "List plugin jobs",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/jobs/{jobId}/runs",
  tags: ["plugins"],
  summary: "List runs for a plugin job",
  description:
    "Instance admins and the local board read every row. Fork: other board users read only rows of the companies " +
    "they are an active member of; rows without a company are left out.",
  request: { params: z.object({ pluginId: z.string(), jobId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/jobs/{jobId}/trigger",
  tags: ["plugins"],
  summary: "Trigger a plugin job",
  request: { params: z.object({ pluginId: z.string(), jobId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/webhooks/{endpointKey}",
  tags: ["plugins"],
  summary: "Deliver an external webhook payload to a plugin",
  request: {
    params: z.object({ pluginId: z.string(), endpointKey: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/dashboard",
  tags: ["plugins"],
  summary: "Get plugin dashboard data",
  description:
    "Instance admins and the local board read every row. Fork: other board users read only rows of the companies " +
    "they are an active member of; rows without a company are left out.",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/bridge/data",
  tags: ["plugins"],
  summary: "Send data via plugin bridge",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        key: z.string(),
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/bridge/action",
  tags: ["plugins"],
  summary: "Send action via plugin bridge",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        key: z.string(),
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/data/{key}",
  tags: ["plugins"],
  summary: "Get plugin data by key (URL-keyed bridge)",
  request: {
    params: z.object({ pluginId: z.string(), key: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/actions/{key}",
  tags: ["plugins"],
  summary: "Invoke a plugin action (URL-keyed bridge)",
  request: {
    params: z.object({ pluginId: z.string(), key: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Instance database backups ────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/instance/database-backups",
  tags: ["instance"],
  summary: "Trigger a database backup",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

// ─── LLM text endpoints ───────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/llms/agent-configuration.txt",
  tags: ["llms"],
  summary: "Get agent configuration as plain text (for LLM context)",
  responses: {
    200: { description: "Plain text agent configuration" },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/llms/agent-configuration/{adapterType}.txt",
  tags: ["llms"],
  summary: "Get agent configuration for a specific adapter type",
  request: { params: z.object({ adapterType: z.string() }) },
  responses: {
    200: { description: "Plain text agent configuration" },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/llms/agent-icons.txt",
  tags: ["llms"],
  summary: "Get agent icon names as plain text",
  responses: {
    200: { description: "Plain text icon list" },
    401: r.unauthorized,
  },
});

// ─── Issues (legacy / misc) ───────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/issues",
  tags: ["issues"],
  summary:
    "Legacy — returns error directing to /api/companies/{companyId}/issues",
  responses: { 400: r.badRequest },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/comments/{commentId}",
  tags: ["issues"],
  summary: "Get a single issue comment",
  request: { params: z.object({ id: z.string(), commentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/external-objects",
  tags: ["issues"],
  summary: "List external objects mentioned by an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/external-object-summary",
  tags: ["issues"],
  summary: "Get external object status summary for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/issues/external-object-summaries",
  tags: ["issues"],
  summary: "Get external object status summaries for issues",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(externalObjectSummariesBodySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/external-objects/refresh",
  tags: ["issues"],
  summary: "Refresh external objects mentioned by an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(refreshExternalObjectsBodySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/external-object-summary",
  tags: ["projects"],
  summary: "Get external object status summary for a project",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Org chart images ─────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/org.svg",
  tags: ["companies"],
  summary: "Get org chart as SVG",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: { description: "SVG image" }, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/org.png",
  tags: ["companies"],
  summary: "Get org chart as PNG",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: { description: "PNG image" }, 401: r.unauthorized },
});

// ─── Company portability (legacy routes) ─────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/issues",
  tags: ["companies"],
  summary: "Legacy — returns error directing to correct issues path",
  responses: { 400: r.badRequest },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/export",
  tags: ["companies"],
  summary: "Export a company (legacy singular form)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companyPortabilityExportSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/export/fidelity",
  tags: ["companies"],
  summary: "Report company data that an export bundle does not include",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/import/preview",
  tags: ["companies"],
  summary: "Preview a company import (legacy route)",
  description:
    "Accepts either the inline JSON body (`application/json`) or the raw company " +
    "package uploaded as a compressed zip (`multipart/form-data` with a `package` " +
    "file field plus a JSON `meta` field carrying the other import fields, or a bare " +
    "`application/zip` body with the `meta` JSON in the `meta` query parameter). The " +
    'zip is unzipped server-side into the same `{ source: { type: "inline", ... } }` ' +
    "bundle the JSON body carries.",
  request: { body: importRequestBody(companyPortabilityPreviewSchema) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/import",
  tags: ["companies"],
  summary: "Apply a company import (legacy route)",
  description:
    "Accepts either the inline JSON body (`application/json`) or the raw company package " +
    "uploaded as a compressed zip (`multipart/form-data` with a `package` file field plus a " +
    "JSON `meta` field, or a bare `application/zip` body with the `meta` JSON in the `meta` " +
    "query parameter); the zip is unzipped server-side into the same import bundle. " +
    "Callers can opt into asynchronous processing: trusted Cloud tenants set the " +
    "`x-paperclip-cloud-async-import: 1` header (browsers cannot — the Cloud harness proxy " +
    "strips inbound `x-paperclip-cloud-*` headers), while board sessions use the proxy-safe " +
    "`?async=1` query parameter. Either way the server responds 202 with a job id and status " +
    "URL instead of holding the connection open for the whole import. While a board actor " +
    "already has an async job running, a resubmit returns 409 carrying the running job's id " +
    "and status URL. Jobs are held in memory and are lost on restart.",
  request: {
    query: z.object({ async: z.enum(["1"]).optional() }),
    body: importRequestBody(companyPortabilityImportSchema),
  },
  responses: {
    200: r.ok(),
    202: { description: "Async import job accepted" },
    400: r.badRequest,
    401: r.unauthorized,
    409: {
      description: "An async import job is already running for this actor",
    },
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: COMPANY_IMPORT_TRANSFERS_API_PATH,
  tags: ["companies"],
  summary: "Declare a chunked company import transfer",
  description:
    "Declares the caller's existing company package .zip as content-addressed byte-range parts " +
    "(whole-file plus per-part sha256). Re-declaring the same zip resumes the prior transfer " +
    "with its uploaded parts intact; the response carries the transfer id and the part indexes " +
    "still missing.",
  request: { body: jsonBody(companyImportTransferDeclarationSchema) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "put",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}/parts/{partIndex}`,
  tags: ["companies"],
  summary: "Upload one declared part of a company import transfer",
  description:
    "Raw part bytes as the request body. The upload is verified against the declared byte size " +
    "and sha256 before it is spooled; re-uploading an already completed part is a no-op success. " +
    "Uploading against a transfer the abandoned-spool sweep has expired returns 410 — the client " +
    "re-creates the transfer.",
  request: {
    params: z.object({ transferId: z.string(), partIndex: z.string() }),
    body: {
      content: {
        "application/octet-stream": {
          schema: {
            type: "string",
            format: "binary",
            description: "The raw part bytes.",
          },
        },
      },
      required: true as const,
    },
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    409: { description: "The transfer has already been applied" },
    410: {
      description: "The transfer expired and its spooled parts were deleted",
    },
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}`,
  tags: ["companies"],
  summary: "Get company import transfer progress",
  description:
    "Resume polling for a chunked import transfer: the transfer status plus which declared " +
    "parts are completed and which are still missing.",
  request: { params: z.object({ transferId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}/preview`,
  tags: ["companies"],
  summary: "Preview a completed company import transfer",
  description:
    "Runs the import preview against the assembled spool without consuming the transfer: the " +
    "ledger run stays open and the parts stay spooled, so the subsequent apply reuses them " +
    "instead of re-uploading. The JSON body carries the same fields as the multipart preview " +
    "route's `meta` field (include, target, collisionStrategy, ...).",
  request: {
    params: z.object({ transferId: z.string() }),
    body: jsonBody(companyPortabilityPreviewSchema.omit({ source: true })),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: {
      description:
        "Parts are still missing, an apply is in progress, or the transfer was already applied",
    },
    410: {
      description: "The transfer expired and its spooled parts were deleted",
    },
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}/apply`,
  tags: ["companies"],
  summary: "Apply a completed company import transfer",
  description:
    "Assembles the spooled parts back into the original zip, verifies the whole file against " +
    "the declared hash fail-closed, and runs it through the same import pipeline as the " +
    "single-shot upload — including the async import job machinery via the proxy-safe " +
    "`?async=1` query parameter. The JSON body carries the same import fields as the multipart " +
    "route's `meta` field (include, target, collisionStrategy, ...). Overlapping applies of " +
    "the same transfer are serialized: exactly one proceeds, the rest get 409.",
  request: {
    params: z.object({ transferId: z.string() }),
    query: z.object({ async: z.enum(["1"]).optional() }),
    body: jsonBody(companyPortabilityImportSchema.omit({ source: true })),
  },
  responses: {
    200: r.ok(),
    202: { description: "Async import job accepted" },
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: {
      description:
        "Parts are still missing, an apply is already in progress, or the transfer was already applied",
    },
    410: {
      description: "The transfer expired and its spooled parts were deleted",
    },
    422: r.unprocessable,
  },
});

// ─── Board claim & CLI auth ───────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/board-claim/{token}",
  tags: ["access"],
  summary: "Get board claim details by token",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/board-claim/{token}/claim",
  tags: ["access"],
  summary: "Claim a board token",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/cli-auth/challenges/{id}",
  tags: ["access"],
  summary: "Get a CLI auth challenge",
  request: { params: z.object({ id: cliAuthChallengeIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound },
});

// ─── Invite onboarding ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/logo",
  tags: ["access"],
  summary: "Get company logo for an invite",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: { description: "Image file" }, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/onboarding",
  tags: ["access"],
  summary: "Get onboarding data for an invite",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/onboarding.txt",
  tags: ["access"],
  summary: "Get onboarding instructions as plain text",
  request: { params: z.object({ token: z.string() }) },
  responses: {
    200: { description: "Plain text onboarding instructions" },
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/skills/index",
  tags: ["access"],
  summary: "Get skills index for an invite",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/skills/{skillName}",
  tags: ["access"],
  summary: "Get a skill by name for an invite",
  request: { params: z.object({ token: z.string(), skillName: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/test-resolution",
  tags: ["access"],
  summary: "Test invite token resolution",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

// ─── Admin ────────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/admin/users/{userId}/company-access",
  tags: ["admin"],
  summary: "Get company access for a user (admin)",
  description:
    "Instance admins and the local board read every membership. Fork: an active company owner or admin reads, " +
    "read-only, a user who shares an active company with them, and only the memberships of their own companies; " +
    "any other user reads as 404. Everyone else gets 403.",
  request: { params: z.object({ userId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/admin/users/{userId}/company-access",
  tags: ["admin"],
  summary: "Set company access for a user (admin)",
  request: {
    params: z.object({ userId: z.string() }),
    body: jsonBody(updateUserCompanyAccessSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/admin/users/{userId}/promote-instance-admin",
  tags: ["admin"],
  summary: "Promote a user to instance admin",
  request: { params: z.object({ userId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/admin/users/{userId}/demote-instance-admin",
  tags: ["admin"],
  summary: "Demote a user from instance admin",
  request: { params: z.object({ userId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Project workspace runtime ────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces/{workspaceId}/runtime-services/{action}",
  tags: ["projects"],
  summary: "Control a runtime service in a project workspace",
  request: {
    params: z.object({
      id: z.string(),
      workspaceId: z.string(),
      action: z.string(),
    }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces/{workspaceId}/runtime-commands/{action}",
  tags: ["projects"],
  summary: "Run a runtime command in a project workspace",
  request: {
    params: z.object({
      id: z.string(),
      workspaceId: z.string(),
      action: z.string(),
    }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Plugin bridge stream ─────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/bridge/stream/{channel}",
  tags: ["plugins"],
  summary: "Subscribe to a plugin bridge SSE stream",
  request: { params: z.object({ pluginId: z.string(), channel: z.string() }) },
  responses: {
    200: { description: "Server-sent event stream (text/event-stream)" },
    401: r.unauthorized,
  },
});

// ─── Plugin UI static ─────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/_plugins/{pluginId}/ui/{filePath}",
  tags: ["plugins"],
  summary: "Serve plugin UI static file",
  request: { params: z.object({ pluginId: z.string(), filePath: z.string() }) },
  responses: { 200: { description: "Static file content" }, 404: r.notFound },
});

// ─── Adapter UI parser ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/adapters/{type}/ui-parser.js",
  tags: ["adapters"],
  summary: "Get adapter UI parser script",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: { description: "JavaScript file" }, 404: r.notFound },
});

// ─── Current route coverage ─────────────────────────────────────────────────

registerCurrentRoute({
  method: "get",
  path: "/api/adapters/{type}",
  tags: ["adapters"],
  summary: "Get adapter registration details",
});

registerCurrentRoute({
  method: "post",
  path: "/api/health/dev-server/restart",
  tags: ["health"],
  summary: "Request a managed dev-server restart",
  responses: {
    202: r.ok(),
    403: r.forbidden,
    404: r.notFound,
    409: { description: "Restart is not required" },
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/bootstrap/claim",
  tags: ["access"],
  summary: "Claim first instance admin from a browser session",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    409: { description: "Instance admin already claimed" },
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/board-api-keys",
  tags: ["access"],
  summary: "List board API keys",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registerCurrentRoute({
  method: "post",
  path: "/api/board-api-keys",
  tags: ["access"],
  summary: "Create a named board API key",
  body: createBoardApiKeySchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/board-api-keys/{keyId}",
  tags: ["access"],
  summary: "Revoke a board API key",
});

registry.registerPath({
  method: "get",
  path: "/api/companies/import/jobs/{jobId}",
  tags: ["companies"],
  summary: "Get company import job status",
  description:
    "A job is readable only by the actor that created it — the board user or the trusted Cloud " +
    "tenant identity from the async import submission. Any other caller gets the same 404 as an " +
    "unknown id. Jobs are held in memory: they are dropped a few minutes after finishing and do " +
    "not survive a server restart.",
  request: { params: z.object({ jobId: z.string() }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

for (const route of [
  ["get", "/api/companies/{companyId}/search", "Search company data"],
  [
    "get",
    "/api/companies/{companyId}/search/extract",
    "Extract company search matches",
  ],
  [
    "get",
    "/api/companies/{companyId}/issues/count",
    "Count issues in a company",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["companies"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/folders",
  tags: ["folders"],
  summary: "List folders for a company item kind",
  query: z.object({ kind: folderKindSchema }),
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders",
  tags: ["folders"],
  summary: "Create a folder",
  body: createFolderSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders/ensure-my",
  tags: ["folders"],
  summary: "Ensure the current user's personal skill folder exists",
  body: ensureMySkillFolderSchema,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/folders/{folderId}",
  tags: ["folders"],
  summary: "Update a folder",
  body: updateFolderSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders/items/move",
  tags: ["folders"],
  summary: "Move an item into or out of a folder",
  body: moveFolderItemSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders/{folderId}/move",
  tags: ["folders"],
  summary: "Move or reorder a folder",
  body: moveFolderSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/folders/{folderId}",
  tags: ["folders"],
  summary: "Delete a folder",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/cost-summary",
  tags: ["costs"],
  summary: "Get issue cost summary",
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/resource-memberships/me/documents/{documentId}",
  tags: ["resource-memberships"],
  summary: "Star or unstar a document resource",
  body: updateDocumentResourceMembershipSchema,
});

for (const route of [
  [
    "get",
    "/api/companies/{companyId}/resource-memberships/me",
    "List current user's resource memberships",
  ],
  [
    "put",
    "/api/companies/{companyId}/resource-memberships/me/agents/{agentId}",
    "Join or leave an agent resource",
  ],
  [
    "put",
    "/api/companies/{companyId}/resource-memberships/me/projects/{projectId}",
    "Join or leave a project resource",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["resource-memberships"],
    summary: route[2],
    ...(route[0] === "put" ? { body: updateResourceMembershipSchema } : {}),
  });
}

for (const route of [
  [
    "get",
    "/api/companies/{companyId}/secret-providers/health",
    "Check configured secret providers",
  ],
  [
    "get",
    "/api/companies/{companyId}/secret-provider-configs",
    "List secret provider configurations",
  ],
  [
    "get",
    "/api/secret-provider-configs/{id}",
    "Get a secret provider configuration",
  ],
  [
    "delete",
    "/api/secret-provider-configs/{id}",
    "Delete a secret provider configuration",
  ],
  [
    "post",
    "/api/secret-provider-configs/{id}/default",
    "Set the default secret provider configuration",
  ],
  [
    "post",
    "/api/secret-provider-configs/{id}/health",
    "Check a secret provider configuration",
  ],
  ["get", "/api/secrets/{id}/usage", "Get secret usage"],
  ["get", "/api/secrets/{id}/access-events", "List secret access events"],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["secrets"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secret-provider-configs",
  tags: ["secrets"],
  summary: "Create a secret provider configuration",
  body: createSecretProviderConfigSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/secret-provider-configs/{id}",
  tags: ["secrets"],
  summary: "Update a secret provider configuration",
  body: updateSecretProviderConfigSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secret-provider-configs/discovery/preview",
  tags: ["secrets"],
  summary: "Preview secret provider discovery",
  body: secretProviderConfigDiscoveryPreviewSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secrets/remote-import/preview",
  tags: ["secrets"],
  summary: "Preview remote secret import",
  body: remoteSecretImportPreviewSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secrets/remote-import",
  tags: ["secrets"],
  summary: "Import remote secrets",
  body: remoteSecretImportSchema,
});

for (const route of [
  ["get", "/api/skills/catalog", "List catalog skills"],
  ["get", "/api/skills/catalog/{catalogId}", "Get a catalog skill"],
  ["get", "/api/skills/catalog/{catalogId}/files", "List catalog skill files"],
  [
    "post",
    "/api/companies/{companyId}/skills/install-catalog",
    "Install a catalog skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/categories",
    "List company skill categories",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/audit",
    "Audit a company skill",
  ],
  [
    "patch",
    "/api/companies/{companyId}/skills/{skillId}",
    "Update a company skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/versions",
    "List skill versions",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/versions",
    "Create a skill version",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/versions/{versionId}",
    "Get a skill version",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/star",
    "Star a company skill",
  ],
  [
    "delete",
    "/api/companies/{companyId}/skills/{skillId}/star",
    "Unstar a company skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/fork-precheck",
    "Preview company skill fork impact",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/fork",
    "Fork a company skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/comments",
    "List skill comments",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/comments",
    "Create a skill comment",
  ],
  [
    "patch",
    "/api/companies/{companyId}/skills/{skillId}/comments/{commentId}",
    "Update a skill comment",
  ],
  [
    "delete",
    "/api/companies/{companyId}/skills/{skillId}/comments/{commentId}",
    "Delete a skill comment",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/reset",
    "Reset a company skill",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["skills"],
    summary: route[2],
    ...(route[0] === "post"
      ? { body: z.record(z.string(), z.unknown()).optional() }
      : {}),
  });
}

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/accepted-plan-decompositions",
  tags: ["issues"],
  summary: "List accepted plan decompositions",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/accepted-plan-decompositions",
  tags: ["issues"],
  summary: "Create accepted plan decomposition child issues",
  body: createAcceptedPlanDecompositionSchema,
});

for (const route of [
  [
    "get",
    "/api/issues/{id}/documents/{key}/annotations",
    "List document annotation threads",
  ],
  [
    "get",
    "/api/issues/{id}/documents/{key}/annotations/{threadId}",
    "Get a document annotation thread",
  ],
  ["post", "/api/issues/{id}/documents/{key}/lock", "Lock an issue document"],
  [
    "post",
    "/api/issues/{id}/documents/{key}/unlock",
    "Unlock an issue document",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["issues"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/documents/{key}/annotations",
  tags: ["issues"],
  summary: "Create a document annotation thread",
  body: createDocumentAnnotationThreadSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/documents/{key}/annotations/{threadId}/comments",
  tags: ["issues"],
  summary: "Add a document annotation comment",
  body: createDocumentAnnotationCommentSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/low-trust/promotions",
  tags: ["issues"],
  summary: "Promote quarantined low-trust output",
  body: z.object({
    sourceArtifactKind: z.enum([
      "comment",
      "document",
      "work_product",
      "issue",
    ]),
    sourceArtifactId: z.string().guid(),
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().min(1).max(8_000),
  }),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/issues/{id}/documents/{key}/annotations/{threadId}",
  tags: ["issues"],
  summary: "Update a document annotation thread",
  body: updateDocumentAnnotationThreadSchema,
});

for (const route of [
  [
    "get",
    "/api/routines/{id}/description/annotations",
    "List routine description annotation threads",
  ],
  [
    "get",
    "/api/routines/{id}/description/annotations/{threadId}",
    "Get a routine description annotation thread",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["routines"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations",
  tags: ["routines"],
  summary: "Create a routine description annotation thread",
  body: createDocumentAnnotationThreadSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations/{threadId}/comments",
  tags: ["routines"],
  summary: "Add a routine description annotation comment",
  body: createDocumentAnnotationCommentSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/routines/{id}/description/annotations/{threadId}",
  tags: ["routines"],
  summary: "Update a routine description annotation thread",
  body: updateDocumentAnnotationThreadSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/diagnostics/blockers",
  tags: ["issues"],
  summary: "Get blocker diagnostics for an issue",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/diagnostics/wakes",
  tags: ["issues"],
  summary: "Get wake diagnostics for an issue",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/diagnostics/subtree",
  tags: ["issues"],
  summary: "Get bounded subtree wake and blocker diagnostics for an issue",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/recovery-actions",
  tags: ["issues"],
  summary: "List issue recovery actions",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/retry",
  tags: ["issues"],
  summary: "Request one durable task retry from current input and preserved results",
  body: taskRetrySchema,
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/recovery-actions/recover-workspace",
  tags: ["issues"],
  summary: "Request safe recovery of a retained workspace without restarting the source turn",
  body: recoverWorkspaceSchema,
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/recovery-actions/resume-workspace-finalization",
  tags: ["issues"],
  summary: "Resume a saved native result after operator verification of the prior workspace owner's stop",
  body: resumeWorkspaceFinalizationSchema,
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/recovery-actions/retry-workspace-export",
  tags: ["issues"],
  summary: "Retry only workspace export for a repaired accepted native result",
  body: retryWorkspaceExportSchema,
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/recovery-actions/reconstruct-workspace",
  tags: ["issues"],
  summary: "Continue from saved task attachments after confirmed destruction of the original workspace",
  body: reconstructWorkspaceSchema,
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/recovery-actions/resolve",
  tags: ["issues"],
  summary: "Resolve an issue recovery action",
  body: resolveIssueRecoveryActionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/scheduled-retry/retry-now",
  tags: ["issues"],
  summary: "Retry a scheduled issue run now",
  // Fork: a run waiting for a device, a Claude account or a slot gets a forced check first.
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, ...resourceWaitCheckNowResponses },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/monitor/check-now",
  tags: ["issues"],
  summary: "Run an issue monitor check now",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/cancel",
  tags: ["issues"],
  summary: "Cancel an issue question interaction",
  body: cancelIssueThreadInteractionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/dismiss",
  tags: ["issues"],
  summary: "Defer a request to conversation history (human board users only)",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/skip",
  tags: ["issues"],
  summary: "Skip a pending issue thread interaction",
  body: skipIssueThreadInteractionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/withdraw",
  tags: ["issues"],
  summary: "Withdraw a pending issue thread interaction",
  body: withdrawIssueThreadInteractionSchema,
});

for (const route of [
  ["get", "/api/routines/{id}/revisions", "List routine revisions"],
  [
    "post",
    "/api/routines/{id}/revisions/{revisionId}/restore",
    "Restore a routine revision",
  ],
  [
    "get",
    "/api/routines/{id}/description/annotations",
    "List routine description annotation threads",
  ],
  [
    "get",
    "/api/routines/{id}/description/annotations/{threadId}",
    "Get a routine description annotation thread",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["routines"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations",
  tags: ["routines"],
  summary: "Create a routine description annotation thread",
  body: createDocumentAnnotationThreadSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations/{threadId}/comments",
  tags: ["routines"],
  summary: "Add a routine description annotation comment",
  body: createDocumentAnnotationCommentSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/routines/{id}/description/annotations/{threadId}",
  tags: ["routines"],
  summary: "Update a routine description annotation thread",
  body: updateDocumentAnnotationThreadSchema,
});

const pluginLocalFolderRequestSchema = z.object({
  path: z.string().min(1),
  access: z.enum(["read", "readWrite"]).optional(),
  requiredDirectories: z.array(z.string()).optional(),
  requiredFiles: z.array(z.string()).optional(),
});

for (const route of [
  [
    "get",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders",
    "List plugin local folders",
  ],
  [
    "get",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders/{folderKey}/status",
    "Get plugin local folder status",
  ],
  [
    "post",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders/{folderKey}/validate",
    "Validate a plugin local folder",
  ],
  [
    "put",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders/{folderKey}",
    "Save a plugin local folder",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["plugins"],
    summary: route[2],
    ...(route[0] === "post" || route[0] === "put"
      ? { body: pluginLocalFolderRequestSchema }
      : {}),
  });
}

// --- Connection intents ------------------------------------------------------

registerCurrentRoute({
  method: "post",
  path: "/api/mcp/project-tools",
  tags: ["projects"],
  summary: "Call project and task tools through the active task run's MCP transport",
  body: z.object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string(), z.number()]).nullable().optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/runtime-tools/github/credentials",
  tags: ["connection-intents"],
  summary:
    "Resolve operation credentials using a run capability with github_credentials scope; browser sessions are rejected",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/mcp/runtime-tools",
  tags: ["connection-intents"],
  summary: "Reject SSE discovery because the runtime tools endpoint supports POST only",
  responses: { 405: { description: "SSE stream is not supported" }, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/mcp/runtime-tools",
  tags: ["connection-intents"],
  summary: "Call the heartbeat-bound runtime tools MCP endpoint",
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/runtime-tools/connections/search",
  tags: ["connection-intents"],
  summary: "Search connections available to the active heartbeat run",
  body: connectionsSearchInputSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/runtime-tools/connections/request",
  tags: ["connection-intents"],
  summary: "Request a connection for the active heartbeat run",
  body: connectionRequestInputSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/connection-intents/{interactionId}/setup-options",
  tags: ["connection-intents"],
  summary: "Get setup options for an addressed connection request",
});

registerCurrentRoute({
  method: "post",
  path: "/api/connection-intents/{interactionId}/phase",
  tags: ["connection-intents"],
  summary: "Update the setup phase for an addressed connection request",
  body: z
    .object({
      phase: z.enum(["requested", "authorizing", "needs_retry"]),
    })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/connection-intents/{interactionId}/complete",
  tags: ["connection-intents"],
  summary: "Complete an addressed connection request",
  body: completeConnectionIntentSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/agents/{id}/connection-intents/{interactionId}/adopt",
  tags: ["connection-intents", "agents"],
  summary: "Validate and atomically adopt an AI connection for a legacy agent",
  body: completeConnectionIntentSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/connection-intents/{interactionId}/decline",
  tags: ["connection-intents"],
  summary: "Decline an addressed connection request",
  body: declineConnectionIntentSchema,
});

// --- AI runtime connections -------------------------------------------------

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connection-pools",
  tags: ["ai-connections"],
  summary: "List company AI connection pools for connection managers",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connection-pools",
  tags: ["ai-connections"],
  summary: "Create or revise an experimental plugin-owned connection pool",
  body: z.object({ pluginKey: z.string().min(1), id: z.string().uuid().optional(), expectedRevision: z.number().int().positive().optional(), config: aiConnectionPoolConfigSchema }).strict(),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/ai-connection-pools/{poolId}",
  tags: ["ai-connections"],
  summary: "Delete a connection pool while retaining task and run records",
  body: z.object({ expectedRevision: z.number().int().positive() }).strict(),
  responses: { 200: r.ok(z.object({ ok: z.literal(true) })), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connection-pools/{poolId}/inspection",
  tags: ["ai-connections"],
  summary: "Inspect authorized pool members and fresh cached usage without probing",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections/{connectionId}/usage",
  tags: ["ai-connections"],
  summary: "Probe the selected AI account’s provider usage limits on demand",
  query: z.object({ grantId: z.string().uuid().optional() }),
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections",
  tags: ["ai-connections"],
  summary: "List available AI connections, personal defaults, and connection-manager access",
  query: z.object({ agentId: z.string().uuid().optional() }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections",
  tags: ["ai-connections"],
  summary: "Validate and connect an AI API key, or reconnect its existing grant",
  body: createAiConnectionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/ai-connections/default",
  tags: ["ai-connections"],
  summary: "Set the signed-in owner’s personal AI default",
  body: z.object({ grantId: z.string().uuid() }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections/{connectionId}/active-runs",
  tags: ["ai-connections"],
  summary: "List active runs attributed to an AI connection",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections/login/{sessionId}",
  tags: ["ai-connections"],
  summary: "Get the connection saved by an owned completed login",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections/pool",
  tags: ["ai-connections"],
  summary: "List the company's ordered AI account pool with usage-limit state",
  query: z.object({ provider: aiProviderSchema.optional() }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/ai-connections/pool",
  tags: ["ai-connections"],
  summary: "Replace the order of the company's shared AI accounts in its pool",
  body: replaceAiConnectionPoolSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/pool/{connectionId}/clear-limit",
  tags: ["ai-connections"],
  summary: "Make a usage-limited pool account available again",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// --- Claude account pool, execution devices and waits (fork) ----------------
//
// Spec 12: routes/ai-account-pool.ts, ai-account-pool-migration.ts,
// execution-devices.ts and the legacy ai-account-hosts.ts. Success bodies are
// named after their packages/shared types. No response carries a credential
// value. Coded errors follow the account pool error contract above.

/** A JSON success body of the named packages/shared type. */
const sharedBody = (type: string, status = "Success") => ({
  description: `${status}: \`${type}\``,
  content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
});

const because = (response: OpenApiResponse, reason: string): OpenApiResponse => ({
  ...response,
  description: `${response.description as string}: ${reason}`,
});

const aiAccountDuplicateResponse = (reason: string) =>
  codedError(`Conflict. \`ai_account_duplicate\`: ${reason}`, ["ai_account_duplicate"]);

const aiAccountBindingForbiddenResponse = (reason: string) =>
  codedError(`Forbidden. \`ai_account_binding_forbidden\`: ${reason}`, ["ai_account_binding_forbidden"]);

const aiAccountInUseResponse = codedError(
  "Conflict. `ai_account_in_use`: agents still use the account. `bindings` names those the caller may see; other companies are a count.",
  ["ai_account_in_use", aiAccountInUseDetailsSchema],
);

const deviceAccountLimitResponse = (reason: string) =>
  codedError(`Conflict. \`device_account_limit\`: ${reason}`, ["device_account_limit", deviceAccountLimitDetailsSchema]);

const aiAccountRouteMovedResponse = codedError(
  "Gone. `ai_account_route_moved`: `details.replacements` names the routes that replace this one.",
  ["ai_account_route_moved", aiAccountRouteMovedDetailsSchema],
);

/** `release=true` frees the agents that use the account; their runs then wait until another one is chosen. */
const aiAccountReleaseQuery = z.object({ release: z.enum(["true"]).optional() });

function registerForkRoute(input: {
  method: string;
  path: string;
  tags: string[];
  summary: string;
  description: string;
  query?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
  responses: Record<string, OpenApiResponse>;
}) {
  const params = paramsSchemaFromPath(input.path);
  registry.registerPath({
    method: input.method,
    path: input.path,
    tags: input.tags,
    summary: input.summary,
    description: input.description,
    request: {
      ...(params ? { params } : {}),
      ...(input.query ? { query: input.query } : {}),
      ...(input.body ? { body: jsonBody(input.body) } : {}),
    },
    responses: input.responses,
  });
}

// My accounts

registerForkRoute({
  method: "get",
  path: "/api/me/ai-accounts",
  tags: ["ai-accounts"],
  summary: "List my Claude accounts",
  description:
    "Board users only; agents get 403. The caller's own pool accounts. `usedBy` names the agents of the caller's " +
    "companies that use each account; other companies are a count.",
  responses: { 200: sharedBody("MyAiAccountsResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "post",
  path: "/api/me/ai-accounts",
  tags: ["ai-accounts"],
  summary: "Add a Claude account that I own",
  description:
    "Board users only. Exactly one source: a pasted `value`; `importFrom: { kind: 'ai_connection', companyId, " +
    "connectionId }`, the caller's own personal grant of a saved Claude connection; or `importFrom: { kind: " +
    "'server_env' }`, the server's environment token, for instance admins only. The caller owns the account, which is " +
    "usable only in companies where its owner is an active member, so a caller with no company gets 422. The token is " +
    "stored encrypted and is never returned or logged.",
  body: createMyAiAccountSchema,
  responses: {
    201: sharedBody("MyAiAccount", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: because(r.forbidden, "an agent, a `server_env` import by a user who is not an instance admin, or a connection that is not the caller's own"),
    409: aiAccountDuplicateResponse("the credential is already in Paperclip, or the caller already has an account with this e-mail hint."),
    422: because(r.unprocessable, "the caller is an active member of no company, or the value does not fit the credential type"),
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/me/ai-accounts/{accountId}",
  tags: ["ai-accounts"],
  summary: "Edit, withdraw or resume my Claude account",
  description:
    "The owner only: another user's account, or a malformed id, answers 404. `status: 'disabled'` withdraws the " +
    "account for every company and `'active'` resumes it; a signed-out account answers 422 to both, because only a new " +
    "token brings it back. `clearProjectRestriction: true` removes the project reservation that limits it to some " +
    "companies. Resuming and clearing the reservation wake the account's waits. Fork (2026-12-02): " +
    "`usageCapPercent` (1–100; 100 or null removes it) is the owner's usage cap: once the provider's latest reading " +
    "puts a window at or above it, the account counts as limited (`limitReason: 'usage_cap'`) until that window " +
    "resets. A change applies to the stored reading at once, and agents on an automatic account order move on.",
  body: updateMyAiAccountSchema,
  responses: {
    200: sharedBody("MyAiAccount"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: aiAccountDuplicateResponse("the owner already has an account with this e-mail hint."),
    422: because(r.unprocessable, "the account is signed out"),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/me/ai-accounts/{accountId}/credential",
  tags: ["ai-accounts"],
  summary: "Replace the token of my Claude account",
  description:
    "The owner only (404 otherwise). The new value must be of the account's credential type (422). The account is " +
    "active again: its limit, strikes and sign-in suspicion are cleared, and its waits are woken. The token is never " +
    "returned or logged.",
  body: replaceAiAccountCredentialSchema,
  responses: {
    200: sharedBody("MyAiAccount"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: aiAccountDuplicateResponse("the credential is already in Paperclip."),
    422: because(r.unprocessable, "the value is of another credential type"),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/me/ai-accounts/{accountId}/clear-limit",
  tags: ["ai-accounts"],
  summary: "Clear the usage limit of my Claude account",
  description:
    "The owner only (404 otherwise), after checking the account: its reset time, strikes, limit episode, probe claim " +
    "and an unconfirmed sign-in failure are cleared, and its waits are woken.",
  responses: { 200: sharedBody("MyAiAccount"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "delete",
  path: "/api/me/ai-accounts/{accountId}",
  tags: ["ai-accounts"],
  summary: "Remove my Claude account",
  description:
    "The owner only (404 otherwise). While agents use the account this answers 409 `ai_account_in_use`, unless " +
    "`release=true`: their bindings then keep pool mode without an account, and their runs wait until another account " +
    "is chosen.",
  query: aiAccountReleaseQuery,
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: aiAccountInUseResponse },
});

// Company accounts and agent bindings

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-accounts",
  tags: ["ai-accounts"],
  summary: "List the Claude accounts available in a company",
  description:
    "Board users with access to the company; agents get 403. The accounts eligible in the company (their owner is an " +
    "active member, and they are neither withdrawn nor reserved for another company's projects), each with `canBind` " +
    "for the caller. With `agentId`, each also carries `selectable`, `reason`, `warning` and `onAgentDevice` for that " +
    "agent; an agent of another company answers 404.",
  query: z.object({ agentId: z.string().uuid().optional() }),
  responses: { 200: sharedBody("CompanyAiAccountsResponse"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-account-bindings",
  tags: ["ai-accounts"],
  summary: "List the Claude account bindings of a company's agents",
  description:
    "Board users with access to the company; agents get 403. Every non-terminated Claude agent, plus agents on other " +
    "adapters that still hold a binding (`supported: false`), so that it can be removed.",
  responses: { 200: sharedBody("CompanyAiAccountBindingsResponse"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "get",
  path: "/api/agents/{agentId}/ai-account",
  tags: ["ai-accounts", "agents"],
  summary: "Get an agent's Claude account binding",
  description:
    "Board users with access to the agent's company, and the agent itself; another agent gets 403, and an agent outside " +
    "the caller's companies answers 404. The binding with the agent's candidate devices; for board users also the " +
    "company's accounts with this agent's `selectable`, `reason` and `warning`.",
  responses: { 200: sharedBody("AgentAiAccountBindingDetail"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "put",
  path: "/api/agents/{agentId}/ai-account",
  tags: ["ai-accounts", "agents"],
  summary: "Bind an agent to a Claude account, its device's own login, or the automatic account order",
  description:
    "The account's owner or a company admin (spec 5.1); agents never change bindings. Checked in one transaction under " +
    "the bindings lock: the account is eligible in the agent's company, the agent is a Claude agent, every candidate " +
    "environment reaches a known device that accepts the credential type, and no device exceeds its account limit. The " +
    "binding applies from the agent's next run; running runs keep their account (`appliesFrom: 'next_run'`, " +
    "`runningRunIds`, `warnings`). Fork (2026-12-02): `{mode: 'auto'}` (company admins) puts the agent on the " +
    "company's automatic account order: the binding stays a `pool_account` row with `autoOrder: true`, and the server " +
    "keeps it on the first account in the order that is not limited or over its usage cap. 422 " +
    "`ai_account_auto_order_empty` without an order, `ai_account_auto_order_unplaceable` when no ordered account fits " +
    "the agent's device.",
  body: setAgentAiAccountSchema,
  responses: {
    200: sharedBody("SetAgentAiAccountResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: aiAccountBindingForbiddenResponse("an agent, a caller who may not bind this account, or an instance admin outside the agent's company."),
    404: r.notFound,
    409: deviceAccountLimitResponse("a device would exceed its account limit. A terminated agent answers 409 without a code."),
    422: codedError(
      "Unprocessable. `ai_account_not_eligible`: the account is not available in the agent's company; only a reservation " +
        "is named. `ai_account_incompatible`: see `details.reason`. `ai_account_auto_order_empty`: the company has no " +
        "automatic account order. `ai_account_auto_order_unplaceable`: no account in the order fits the agent's device.",
      ["ai_account_not_eligible", aiAccountNotEligibleDetailsSchema],
      ["ai_account_incompatible", aiAccountIncompatibleDetailsSchema],
      ["ai_account_auto_order_empty"],
      ["ai_account_auto_order_unplaceable"],
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-account-order",
  tags: ["ai-accounts"],
  summary: "Get a company's automatic Claude account order",
  description:
    "Fork (owner decision 2026-12-02). Board users with access to the company; agents get 403. `accountIds` is the " +
    "order, first account first; agents on the automatic order run on the first account there that is not limited or " +
    "over its usage cap. `autoAgentCount` counts the agents that follow it; `canChange` is true for company admins.",
  responses: { 200: sharedBody("CompanyAiAccountOrderResponse"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/ai-account-order",
  tags: ["ai-accounts"],
  summary: "Set a company's automatic Claude account order",
  description:
    "Fork (owner decision 2026-12-02). Company admins only; agents and other members get 403. Replaces the whole " +
    "order (at most 20 accounts, each once, each available in the company). The company's automatic agents are " +
    "checked at once and move to the first account in the new order that can serve them; running runs keep their " +
    "account. An empty order answers 409 `ai_account_auto_order_in_use` while agents follow it.",
  body: setCompanyAiAccountOrderSchema,
  responses: {
    200: sharedBody("CompanyAiAccountOrderResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: codedError("Conflict. `ai_account_auto_order_in_use`: agents still follow the order.", ["ai_account_auto_order_in_use"]),
    422: codedError("Unprocessable. `ai_account_not_eligible`: an account is not available in the company.", ["ai_account_not_eligible"]),
  },
});

registerForkRoute({
  method: "delete",
  path: "/api/agents/{agentId}/ai-account",
  tags: ["ai-accounts", "agents"],
  summary: "Remove an agent's Claude account binding",
  description:
    "A company admin, or the owner of the agent's current account. From its next run the agent uses its AI connection " +
    "or its device's own login again, and its waits are woken.",
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: aiAccountBindingForbiddenResponse("an agent, or a caller who is neither a company admin nor the owner of the agent's account."),
    404: r.notFound,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/agents/{agentId}/ai-account/review",
  tags: ["ai-accounts", "agents"],
  summary: "Confirm an agent's migrated Claude account binding",
  description: "Company admins only. Sets `reviewedAt` on a binding the backfill made; an agent without a binding answers 404.",
  responses: {
    200: sharedBody("AgentAiAccountBindingSummary"),
    401: r.unauthorized,
    403: aiAccountBindingForbiddenResponse("the caller is not a company admin."),
    404: r.notFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/agents/{agentId}/codex-fallback",
  tags: ["ai-accounts", "agents"],
  summary: "Get an agent's Codex fallback",
  description:
    "Board users with access to the agent's company. Whether the Claude agent runs on its device's own Codex login while " +
    "its Claude account is at its usage limit, whether that is happening now (`active`, `claudeUntil`), and whether Codex " +
    "is turned off on the device for a while (`codexBlockedUntil`).",
  responses: { 200: sharedBody("AgentCodexFallbackView"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "put",
  path: "/api/agents/{agentId}/codex-fallback",
  tags: ["ai-accounts", "agents"],
  summary: "Turn an agent's Codex fallback on or off",
  description:
    "Company admins only. Only a Claude agent whose default environment is an active device (sandbox) environment can " +
    "turn it on. Turning it on wakes the agent's Claude limit waits, so waiting tasks start on Codex at once. Logged as " +
    "`agent.codex_fallback_updated` in the agent's company.",
  body: setAgentCodexFallbackSchema,
  responses: {
    200: sharedBody("AgentCodexFallbackView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

// Instance accounts and the binding backfill

registerForkRoute({
  method: "get",
  path: "/api/instance/ai-accounts",
  tags: ["ai-accounts"],
  summary: "List every Claude account (instance admin)",
  description:
    "Every pool account, masked, legacy accounts and accounts without an owner included, with the companies whose " +
    "agents use it.",
  responses: { 200: sharedBody("InstanceAiAccountsResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "patch",
  path: "/api/instance/ai-accounts/{accountId}",
  tags: ["ai-accounts"],
  summary: "Disable, re-enable or transfer a Claude account (instance admin)",
  description:
    "`adminDisabled: true` withdraws the account for every company. It is separate from the owner's own pause, so " +
    "re-enabling never resumes an account its owner withdrew. `reason` records why. `ownerUserId` transfers the " +
    "account to another existing user; the transfer is logged in the old and the new owner's companies and wakes the " +
    "account's waits, while its limit and sign-in state stay.",
  body: updateInstanceAiAccountSchema,
  responses: {
    200: sharedBody("InstanceAiAccountSummary"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: aiAccountDuplicateResponse("the new owner already has an account with this e-mail hint."),
    422: codedError("Unprocessable. `ai_account_owner_unknown`: no user has this id.", ["ai_account_owner_unknown"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/instance/ai-accounts/{accountId}/clear-limit",
  tags: ["ai-accounts"],
  summary: "Clear the usage limit of a Claude account (instance admin)",
  description:
    "As the owner's clear-limit: the reset time, strikes, limit episode, probe claim and an unconfirmed sign-in failure " +
    "are cleared, and the account's waits are woken.",
  responses: { 200: sharedBody("InstanceAiAccountSummary"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "delete",
  path: "/api/instance/ai-accounts/{accountId}",
  tags: ["ai-accounts"],
  summary: "Remove a Claude account (instance admin)",
  description:
    "While agents use the account this answers 409 `ai_account_in_use`, naming every binding, unless `release=true`: " +
    "the bindings then keep pool mode without an account, and their runs wait until another account is chosen.",
  query: aiAccountReleaseQuery,
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: aiAccountInUseResponse },
});

registerForkRoute({
  method: "get",
  path: "/api/instance/ai-accounts/migration",
  tags: ["ai-accounts"],
  summary: "Get the Claude account binding backfill report (instance admin)",
  description:
    "The boot backfill (`ai-account-bindings-v1`): `status` (`pending`, with a null `summary`, before it ever ran), " +
    "attempts, last error, the bound, unassigned and unbound agents and the over-limit devices, plus a fresh go/no-go " +
    "preview of the Claude agents that ran on a legacy device pool in the last 7 days. Each entry's `plan` is `use`, " +
    "`wait`, `none` (its runs get no pool account and use the device's own login; `reason` says why) or `refuse`, and " +
    "`companyName` names its company. `go` is true when every entry plans `use`.",
  responses: { 200: sharedBody("AiAccountMigrationReport"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "post",
  path: "/api/instance/ai-accounts/migration/run",
  tags: ["ai-accounts"],
  summary: "Re-run the Claude account binding backfill (instance admin)",
  description:
    "An idempotent re-run, logged as the calling admin: it adds only the bindings an earlier run could not make. It " +
    "takes no body and answers 200 with the report, also when the run failed (`status: 'failed'`, `lastError`).",
  responses: { 200: sharedBody("AiAccountMigrationReport"), 401: r.unauthorized, 403: r.forbidden },
});

// Execution devices and wait notices

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/devices",
  tags: ["execution-devices"],
  summary: "List the execution devices a company sees",
  description:
    "Board users with access to the company; agents get 403. A device is visible when the company's agents' candidate " +
    "environments reach it, or its managing plugin lists the company as served. Other companies' accounts are a count, " +
    "and an owner is shown for display only.",
  responses: { 200: sharedBody("CompanyExecutionDevicesResponse"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/devices/{deviceId}",
  tags: ["execution-devices"],
  summary: "Get an execution device with the company's waits on it",
  description:
    "Board users with access to the company. `waits` lists the company's tasks that wait for the device. A device the " +
    "company cannot see, an unknown id and a malformed id all answer 404.",
  responses: { 200: sharedBody("ExecutionDeviceDetail"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/devices/{deviceId}/check-now",
  tags: ["execution-devices"],
  summary: "Check an execution device now",
  description:
    "Active non-viewer members and company admins; viewers get 403. A forced availability check of the device's " +
    "environments available to the company, in the company's context, then a wake that starts the company's waits " +
    "there; each is still re-checked before it runs. Once a minute per device and company. A device the company cannot " +
    "see answers 404. Logged as `execution_device.checked`.",
  responses: {
    200: sharedBody("ExecutionDeviceCheckNowResponse"),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: {
      ...resourceWaitCheckNowResponses[429]!,
      headers: { "Retry-After": { description: "Seconds until the next check may run", schema: { type: "integer" } } },
    },
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/execution-wait-settings",
  tags: ["execution-devices"],
  summary: "Get a company's wait notice settings",
  description:
    "Board users with access to the company. A null `notifyAfterHours` uses `instanceDefaultHours`; 0 never notifies " +
    "of device waits.",
  responses: { 200: sharedBody("ExecutionWaitSettings"), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/execution-wait-settings",
  tags: ["execution-devices"],
  summary: "Change a company's wait notice settings",
  description:
    "Company admins only. A partial update: keys left out keep their value, and an empty body keeps every value. Logged " +
    "as `company.execution_wait_settings_updated`. Answers with the full settings.",
  body: updateExecutionWaitSettingsSchema,
  responses: { 200: sharedBody("ExecutionWaitSettings"), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "get",
  path: "/api/instance/devices",
  tags: ["execution-devices"],
  summary: "List every execution device (instance admin)",
  description:
    "Every device with its keys, environments, owner, account limit, over-limit state, duplicate hints, and accounts " +
    "with labels.",
  responses: { 200: sharedBody("InstanceExecutionDevicesResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "patch",
  path: "/api/instance/devices/{deviceId}",
  tags: ["execution-devices"],
  summary: "Rename an execution device or change its account limit (instance admin)",
  description:
    "A changed limit re-checks the device's over-limit flag, and a higher one wakes its slot waits. Logged as " +
    "`execution_device.updated` in the companies whose agents use the device.",
  body: updateExecutionDeviceSchema,
  responses: {
    200: sharedBody("InstanceExecutionDeviceSummary"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: deviceAccountLimitResponse(
      "the new limit is lower than the current one and below the distinct pool accounts bound to agents that can run " +
        "on the device; every account is named. Raising a limit is never refused, also on a device over its limit. A " +
        "name another device has answers 409 without a code.",
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/instance/devices/{deviceId}/link-target",
  tags: ["execution-devices"],
  summary: "Link an execution device to a plugin-reported target (instance admin)",
  description:
    "One machine reached two ways becomes one device: the target key, provider and managing plugin are written onto " +
    "this device, a machine reached over SSH, and a device the plugin reported for the target earlier is merged into " +
    "it; its run slots, explicit environment mappings and open waits move here. Logged as `execution_device.linked`; a " +
    "merge that leaves the device over its limit also records the over-limit notice.",
  body: linkDeviceTargetSchema,
  responses: {
    200: sharedBody("InstanceExecutionDeviceSummary"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: because(r.notFound, "an unknown device, or a plugin that is not installed or does not provide `provider`"),
    409: because(
      r.conflict,
      "the device cannot take a target or has another one, several installed plugins provide `provider`, or the target is linked to another machine",
    ),
  },
});

// Legacy host routes: device administration (instance admins)

registerForkRoute({
  method: "get",
  path: "/api/instance/ai-hosts",
  tags: ["ai-accounts"],
  summary: "List execution devices with their mapped environments and legacy accounts (instance admin)",
  description:
    "Devices with their explicitly mapped environments and the accounts first added to them under the per-device " +
    "pools, each with its `owner`, `origin` and masked `emailHint`, plus the active environments without an explicit " +
    "mapping (they may still reach a device Paperclip derives for them). Accounts are managed through " +
    "`/api/me/ai-accounts` and `/api/instance/ai-accounts`.",
  responses: { 200: sharedBody("AiAccountHostsResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "post",
  path: "/api/instance/ai-hosts",
  tags: ["ai-accounts"],
  summary: "Add an execution device (instance admin)",
  description:
    "Any kind but `external`: a plugin device comes only from its environment driver plugin's reports. Adding a " +
    "device writes no activity: no agent uses it before an environment is mapped to it.",
  body: createAiAccountHostSchema,
  responses: {
    201: r.ok(),
    400: because(r.badRequest, "including kind `external`"),
    401: r.unauthorized,
    403: r.forbidden,
    409: because(r.conflict, "a device with this name already exists"),
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/instance/ai-hosts/{hostId}",
  tags: ["ai-accounts"],
  summary: "Rename a device or change its account limit (instance admin)",
  description:
    "A changed limit re-checks the device's over-limit flag and wakes its waits. Logged as `execution_device.updated` " +
    "in the companies whose agents use the device; a request that changes no field writes no activity. A malformed id " +
    "answers 404.",
  body: updateAiAccountHostSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: deviceAccountLimitResponse(
      "the new limit is below the distinct pool accounts bound to agents that can run on the device. A name another " +
        "device has answers 409 without a code.",
    ),
  },
});

registerForkRoute({
  method: "delete",
  path: "/api/instance/ai-hosts/{hostId}",
  tags: ["ai-accounts"],
  summary: "Remove a device; accounts added to it stay (instance admin)",
  description:
    "Never refused for the account limit. Afterwards every device's over-limit flag is re-checked, and the waits on " +
    "the environments that were mapped to it are woken. Logged as `execution_device.deleted` in the companies that " +
    "used the device. A malformed id answers 404.",
  responses: { 200: r.ok(z.object({ ok: z.literal(true) })), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerForkRoute({
  method: "put",
  path: "/api/instance/ai-hosts/{hostId}/environments",
  tags: ["ai-accounts"],
  summary: "Replace the environments mapped to a device (instance admin)",
  description:
    "An environment listed here moves off any other device. Each environment's driver must suit the device kind: the " +
    "server takes `local`, an SSH host `ssh`, a computer `ssh` and `sandbox`, a plugin device `sandbox`. The edit is one locked " +
    "transaction and is not saved when it is refused. Logged as `execution_device.updated` in the companies that " +
    "used the device before or after; other companies' environments are a count. Answers `{ host, environments }`. " +
    "A malformed id answers 404.",
  body: setAiAccountHostEnvironmentsSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: deviceAccountLimitResponse("a device the edit touches would end over its account limit with an account it did not have."),
    422: because(r.unprocessable, "a driver the device kind does not take"),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/instance/ai-hosts/{hostId}/accounts",
  tags: ["ai-accounts"],
  summary: "Retired: add a Claude account to a device",
  description:
    "Answers 410 to every caller, whatever the body. Claude accounts belong to the person who adds them: add one with " +
    "`POST /api/me/ai-accounts`, then assign it with `PUT /api/agents/{agentId}/ai-account`.",
  responses: { 410: aiAccountRouteMovedResponse },
});

registerForkRoute({
  method: "put",
  path: "/api/instance/ai-accounts/{accountId}/projects",
  tags: ["ai-accounts"],
  summary: "Retired: reserve a Claude account for projects",
  description:
    "Answers 410 to every caller. A reserved account serves only the companies of its projects until its owner clears " +
    "that with `PATCH /api/me/ai-accounts/{accountId}` and `clearProjectRestriction: true`.",
  responses: { 410: aiAccountRouteMovedResponse },
});

// --- Tool access -------------------------------------------------------------

for (const [method, suffix, summary] of [
  ["get", "", "Get prompt injection settings and eligible shared OpenRouter connections; non-managers receive no settings or choices"],
  ["put", "", "Configure opt-in prompt injection model checks as a board connection manager"],
  ["get", "/models", "List OpenRouter model suggestions for an authorized shared connection as a board connection manager"],
  ["post", "/test", "Classify two fixed billed samples using saved settings as a board connection manager; fallback is not a passing model test"],
] as const) registerCurrentRoute({
  method, path: `/api/companies/{companyId}/prompt-injection-prevention${suffix}`,
  tags: ["prompt-injection-prevention"], summary,
  ...(method === "put" ? { body: updatePromptInjectionPreventionSchema } : {}),
  ...(method === "post" ? { body: z.object({}).strict() } : {}),
  ...(suffix === "/models" ? { query: z.object({ connectionId: z.string().uuid() }) } : {}),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

for (const [method, suffix, summary] of [
  ["get", "", "Get fast response settings and compatible shared API connections"],
  ["put", "", "Configure the company fast response model"],
  ["get", "/models", "List models for an authorized API connection"],
  ["get", "/availability", "Check fast response configuration without contacting the provider"],
  ["post", "/test", "Generate a fixed billed fast response sample"],
  ["get", "/history", "List fast response accounting and publication outcomes"],
] as const) registerCurrentRoute({ method, path: `/api/companies/{companyId}/fast-response${suffix}`, tags: ["fast-responses"], summary,
  ...(method === "put" ? { body: updateFastResponseSchema } : {}), responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable } });

const observabilitySignalReceiptSchema = z.object({
  status: z.enum(["accepted", "rejected", "failed"]), httpStatus: z.number().int().nullable(),
  rejectedRecords: z.number().int().nonnegative(), errorCode: z.string().nullable(), message: z.string().nullable(), durationMs: z.number().nonnegative(),
}).strict();
const observabilityReceiptSchema = z.object({
  revision: z.string().uuid(), marker: z.string(), source: z.literal("control_plane"),
  startedAt: z.string().datetime(), finishedAt: z.string().datetime(), status: z.enum(["accepted", "partial", "failed"]),
  signals: z.object({ logs: observabilitySignalReceiptSchema, traces: observabilitySignalReceiptSchema }).strict(),
}).strict();
const observabilitySettingsEnvelopeSchema = z.object({ canManage: z.boolean(), settings: z.object({
  companyId: z.string().uuid(), revision: z.string().uuid(), enabled: z.boolean(), destination: agentObservabilityDestinationSchema,
  capture: agentObservabilityCaptureSchema, credentialsConfigured: z.boolean(), headerNames: z.array(z.string()),
  updatedAt: z.string().datetime(), lastTest: observabilityReceiptSchema.nullable(),
}).strict().nullable() }).strict();
registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/observability", tags: ["agent-observability"],
  summary: "Read masked company agent export settings; board connection managers only",
  responses: { 200: r.ok(observabilitySettingsEnvelopeSchema), 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "put", path: "/api/companies/{companyId}/observability", tags: ["agent-observability"],
  summary: "Save revision-checked agent export settings without contacting the destination", body: updateAgentObservabilitySchema,
  responses: { 200: r.ok(observabilitySettingsEnvelopeSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "delete", path: "/api/companies/{companyId}/observability", tags: ["agent-observability"],
  summary: "Remove revision-checked company export settings and retire owned credentials", body: agentObservabilityRevisionSchema,
  responses: { 200: r.ok(observabilitySettingsEnvelopeSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/observability/test", tags: ["agent-observability"],
  summary: "Send synthetic logs and traces from the control plane; destination failure returns a sanitized receipt", body: agentObservabilityRevisionSchema,
  responses: { 200: r.ok(observabilityReceiptSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/decision-model", tags: ["decision-models"],
  summary: "Get decision settings, compatible connections, and manager capability",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "put", path: "/api/companies/{companyId}/decision-model", tags: ["decision-models"],
  summary: "Configure the company decision model as a connection manager", body: updateDecisionModelSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/decision-model/availability", tags: ["decision-models"],
  summary: "Check local decision configuration and caller authorization without contacting a provider",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/decision-model/test", tags: ["decision-models"],
  summary: "Run the fixed billed three-question setup test as a connection manager",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/decision-model/history", tags: ["decision-models"],
  summary: "List decision metadata and charges with authorized task links",
  query: costReportQuerySchema.extend({ limit: z.coerce.number().int().min(1).max(500).optional() }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/gallery",
  tags: ["tool-access"],
  summary: "List tool app gallery entries",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/apps/{galleryKey}/preflight",
  tags: ["tool-access"],
  summary:
    "Inspect a curated app's public MCP and OAuth metadata without credentials or registration",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/apps/connect",
  tags: ["tool-access"],
  summary: "Create a draft app connection from gallery input",
  body: connectToolAppSchema,
  responses: {
    200: r.ok(),
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/apps/{connectionId}/finish",
  tags: ["tool-access"],
  summary: "Finish a gallery app connection and profile setup",
  body: finishToolAppSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/apps/{connectionId}/finalize-oauth-access",
  tags: ["tool-access"],
  summary: "Choose personal or company-wide access after OAuth sign-in",
  body: finalizeOAuthAccessSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/apps/attention",
  tags: ["tool-access"],
  summary: "List tool apps needing attention",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/action-requests",
  tags: ["tool-access"],
  summary: "List pending tool action requests",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/examples",
  tags: ["tool-access"],
  summary: "List installable tool examples",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/examples/{id}/install",
  tags: ["tool-access"],
  summary: "Install a safe tool example",
  responses: {
    200: r.ok(),
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/examples/{id}/smoke",
  tags: ["tool-access"],
  summary: "Run tool example governance smoke checks",
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/applications",
  tags: ["tool-access"],
  summary: "List tool applications",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/applications",
  tags: ["tool-access"],
  summary: "Create a tool application",
  body: createToolApplicationSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-applications/{applicationId}",
  tags: ["tool-access"],
  summary: "Update a tool application",
  body: updateToolApplicationSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-applications/{applicationId}",
  tags: ["tool-access"],
  summary: "Delete a tool application",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/connections",
  tags: ["tool-access"],
  summary: "List tool connections",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/connections",
  tags: ["tool-access"],
  summary: "Create a tool connection",
  body: createToolConnectionSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}",
  tags: ["tool-access"],
  summary: "Get a tool connection",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/connections/{connectionId}/start-authorization",
  tags: ["tool-access"],
  summary: "Start user authorization for a tool connection",
  body: startConnectionAuthorizationSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/agents/me/connections/{connectionId}/start-authorization",
  tags: ["tool-access"],
  summary: "Start user authorization for an agent tool connection",
  body: startConnectionAuthorizationSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/grants",
  tags: ["tool-access"],
  summary: "List tool connection grants",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/grants/installations",
  tags: ["tool-access"],
  summary: "Add an installation grant to a tool connection",
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}/delegations",
  tags: ["tool-access"],
  summary: "Delegate a personal tool connection grant to an agent",
  body: createConnectionGrantDelegationSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}/delegations/{delegationId}",
  tags: ["tool-access"],
  summary: "Revoke a personal tool connection grant delegation",
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}",
  tags: ["tool-access"],
  summary: "Revoke a tool connection grant",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/usage",
  tags: ["tool-access"],
  summary: "Get tool connection usage",
});

registerCurrentRoute({
  method: "put",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}/members",
  tags: ["tool-access"],
  summary: "Replace the member audience of a tool connection grant",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/railway/ssh",
  tags: ["tool-access"],
  summary: "Prepare, enable, or remove a Railway container SSH key",
  body: configureRailwaySshSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/installs",
  tags: ["tool-access"],
  summary: "List tool connection installs",
});

registerCurrentRoute({
  method: "put",
  path: "/api/tool-connections/{connectionId}/installs",
  tags: ["tool-access"],
  summary: "Sync tool connection installs",
  body: putToolConnectionInstallsSchema,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-connections/{connectionId}",
  tags: ["tool-access"],
  summary: "Update a tool connection",
  body: updateToolConnectionSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-connections/{connectionId}",
  tags: ["tool-access"],
  summary: "Archive a tool connection",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/health-check",
  tags: ["tool-access"],
  summary: "Run a tool connection health check",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/reconnect",
  tags: ["tool-access"],
  summary: "Reconnect a tool app with replacement credentials",
  body: reconnectToolAppSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/catalog/refresh",
  tags: ["tool-access"],
  summary: "Refresh a tool connection catalog",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/catalog",
  tags: ["tool-access"],
  summary: "List a tool connection catalog",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/activity",
  tags: ["tool-access"],
  summary: "List tool connection activity",
});

for (const provider of ["aggregator", "composio"] as const) {
  registerCurrentRoute({
    method: "get", path: `/api/tool-connections/{connectionId}/${provider}/apps`, tags: ["tool-access"],
    summary: "List upstream account observations for the current connection manager",
  });
  registerCurrentRoute({
    method: "post", path: `/api/tool-connections/{connectionId}/${provider}/apps/sync`, tags: ["tool-access"],
    summary: "Start upstream account discovery without changing tool access",
    body: provider === "aggregator" ? aggregatorAppsSyncSchema : composioAppsSyncSchema,
  });
  registerCurrentRoute({
    method: "post", path: `/api/tool-connections/{connectionId}/${provider}/apps/refresh`, tags: ["tool-access"],
    summary: "Refresh upstream account observations",
    body: provider === "aggregator" ? aggregatorAppsRefreshSchema : composioAppsRefreshSchema,
  });
}
registerCurrentRoute({
  method: "put", path: "/api/tool-connections/{connectionId}/aggregator/discovery", tags: ["tool-access"],
  summary: "Save manager-owned optional Arcade account discovery credentials",
  body: arcadeDiscoverySetupSchema,
});
registerCurrentRoute({
  method: "post", path: "/api/tool-connections/{connectionId}/composio/apps/{toolkit}/setup", tags: ["tool-access"],
  summary: "Start or verify Composio app authorization through a saved gateway",
  body: composioAppSetupSchema,
});
registerCurrentRoute({
  method: "post", path: "/api/tool-connections/{connectionId}/composio/apps/{toolkit}/accounts", tags: ["tool-access"],
  summary: "Manage a Composio account through a saved gateway",
  body: composioAppAccountSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/test-agents",
  tags: ["tool-access"],
  summary: "List agents available for tool connection test calls",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/test-agents/{agentId}/access",
  tags: ["tool-access"],
  summary: "Summarize one agent's effective access to a tool connection",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/test-calls",
  tags: ["tool-access"],
  summary: "Run a tool connection test call",
  body: toolConnectionTestCallSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
    501: r.ok(),
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/test-calls/{actionRequestId}",
  tags: ["tool-access"],
  summary: "Get a tool connection test call status",
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    501: r.ok(),
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tools/oauth/{connectionId}/start",
  tags: ["tool-access"],
  summary: "Start OAuth sign-in for a tool connection",
  body: startToolOAuthSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/callback",
  tags: ["tool-access"],
  summary: "Handle a tool app OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/cloud-connector/callback",
  tags: ["tool-access"],
  summary: "Handle a brokered Paperclip Cloud OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/paperclip-id/callback",
  tags: ["tool-access"],
  summary: "Handle a legacy brokered Paperclip ID OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/cloud-connector/enrollment",
  tags: ["tool-access"],
  summary: "Get Paperclip Cloud connector enrollment status",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tools/oauth/cloud-connector/enrollment",
  tags: ["tool-access"],
  summary: "Start Paperclip Cloud connector enrollment",
  body: z
    .object({ companyId: z.string().min(1), label: z.string().optional() })
    .strict(),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/cloud-connector/enrollment-callback",
  tags: ["tool-access"],
  summary: "Complete Paperclip Cloud connector enrollment",
  query: z
    .object({
      enrollment_id: z.string().min(1),
      approval_code: z.string().min(1),
      state: z.string().min(1),
    })
    .strict(),
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/vercel-connect/callback",
  tags: ["tool-access"],
  summary: "Handle a managed Vercel Connect OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/profiles",
  tags: ["tool-access"],
  summary: "List tool access profiles with entries and bindings",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/profiles",
  tags: ["tool-access"],
  summary: "Create a tool access profile",
  body: createToolProfileWithEntriesSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/profiles/effective/agents/{agentId}",
  tags: ["tool-access"],
  summary: "Resolve effective tool access profiles for an agent",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-profiles/{profileId}/new-tools",
  tags: ["tool-access"],
  summary: "List new catalog tools pending profile review",
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-profiles/{profileId}",
  tags: ["tool-access"],
  summary: "Update a tool access profile",
  body: updateToolProfileWithEntriesSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-profiles/{profileId}/duplicate",
  tags: ["tool-access"],
  summary: "Duplicate a tool access profile",
  body: duplicateToolProfileSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-profiles/{profileId}",
  tags: ["tool-access"],
  summary: "Delete a tool access profile",
  body: deleteToolProfileSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-profiles/{profileId}/new-tools/review",
  tags: ["tool-access"],
  summary: "Review new catalog tools for a profile",
  body: reviewToolProfileNewToolsSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-profiles/{profileId}/entries",
  tags: ["tool-access"],
  summary: "Create a tool access profile entry",
  body: createToolProfileEntryForProfileSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-profile-entries/{entryId}",
  tags: ["tool-access"],
  summary: "Update a tool access profile entry",
  body: updateToolProfileEntrySchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-profile-entries/{entryId}",
  tags: ["tool-access"],
  summary: "Delete a tool access profile entry",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/profiles/{profileId}/bind",
  tags: ["tool-access"],
  summary:
    "Bind a tool access profile to a company, agent, project, routine, or issue",
  body: createToolProfileBindingForProfileSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/profiles/{profileId}/unbind",
  tags: ["tool-access"],
  summary:
    "Unbind a tool access profile from a company, agent, project, routine, or issue",
  body: unbindToolProfileBindingSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/runtime-slots",
  tags: ["tool-access"],
  summary: "List MCP runtime slots",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/runtime-slots/{id}/stop",
  tags: ["tool-access"],
  summary: "Stop a local stdio MCP runtime slot",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/runtime-slots/{id}/restart",
  tags: ["tool-access"],
  summary: "Restart a local stdio MCP runtime slot",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/runtime-health",
  tags: ["tool-access"],
  summary: "Summarize MCP runtime health and alert recommendations",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/runs/{runId}/decisions",
  tags: ["tool-access"],
  summary: "Get governed tool decisions for a run transcript",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/trust-rules",
  tags: ["tool-access"],
  summary: "List tool trust rules",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/policies",
  tags: ["tool-access"],
  summary: "List tool policies",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policies/reorder",
  tags: ["tool-access"],
  summary: "Reorder tool policies",
  body: reorderToolPoliciesSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policies",
  tags: ["tool-access"],
  summary: "Create a tool policy",
  body: createToolPolicySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policies/{policyId}/duplicate",
  tags: ["tool-access"],
  summary: "Duplicate a tool policy",
  body: duplicateToolPolicySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/tools/policies/{policyId}",
  tags: ["tool-access"],
  summary: "Update a tool policy",
  body: updateToolPolicySchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/tools/policies/{policyId}",
  tags: ["tool-access"],
  summary: "Delete a tool policy",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/action-requests/{actionRequestId}/trust-rule",
  tags: ["tool-access"],
  summary: "Create a tool trust rule from an action request",
  body: createToolTrustRuleFromActionRequestSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/trust-rules/{policyId}/revoke",
  tags: ["tool-access"],
  summary: "Revoke a tool trust rule",
  body: revokeToolTrustRuleSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/stdio-templates",
  tags: ["tool-access"],
  summary: "List approved stdio MCP templates",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/stdio-templates",
  tags: ["tool-access"],
  summary: "Create an approved stdio MCP template",
  body: createToolStdioCommandTemplateSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/stdio-templates/{templateId}/disable",
  tags: ["tool-access"],
  summary: "Disable an approved stdio MCP template",
  body: disableToolStdioCommandTemplateSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/mcp/import-json",
  tags: ["tool-access"],
  summary: "Preview MCP JSON import",
  body: importMcpJsonSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policy/test",
  tags: ["tool-access"],
  summary: "Test tool policy decision",
  body: toolPolicyTestRequestSchema,
});

// --- Tool gateway ------------------------------------------------------------

const toolGatewaySessionSchema = z.object({
  companyId: z.string().optional(),
  agentId: z.string().optional(),
  runId: z.string().optional(),
  issueId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  ttlMs: z.number().int().positive().optional(),
});

const toolGatewayCallSchema = z.object({
  tool: z.string(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  timeoutMs: z.number().int().positive().optional(),
  approvedActionRequestId: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

const toolGatewayCompanyQuerySchema = z.object({
  companyId: z.string().optional(),
});
const toolGatewayCompanyBodySchema = z
  .object({
    companyId: z.string(),
  })
  .passthrough();

const mcpGatewayProtocolSchema = z.record(z.string(), z.unknown());

registerCurrentRoute({
  method: "get",
  path: "/mcp/gateways/{gatewayPublicId}",
  tags: ["tool-gateway"],
  summary: "Describe a public MCP gateway endpoint",
});

registerCurrentRoute({
  method: "post",
  path: "/mcp/gateways/{gatewayPublicId}",
  tags: ["tool-gateway"],
  summary: "Handle MCP gateway protocol requests by public id",
  body: mcpGatewayProtocolSchema,
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: r.ok(),
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/gateways",
  tags: ["tool-gateway"],
  summary: "List named MCP gateways",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/gateways",
  tags: ["tool-gateway"],
  summary: "Create a named MCP gateway",
  body: createToolMcpGatewaySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-gateway/gateways/{gatewayId}",
  tags: ["tool-gateway"],
  summary: "Update a named MCP gateway",
  body: toolGatewayCompanyBodySchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/gateways/{gatewayId}/tokens",
  tags: ["tool-gateway"],
  summary: "Create a named MCP gateway token",
  body: toolGatewayCompanyBodySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/gateway-tokens/{tokenId}/revoke",
  tags: ["tool-gateway"],
  summary: "Revoke a named MCP gateway token",
  body: toolGatewayCompanyQuerySchema.required({ companyId: true }),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

const museBindingPath = "/api/companies/{companyId}/agents/{agentId}/muse-binding";
const museBindingIdentitySchema = z.object({ bindingId: z.uuid(), generation: z.number().int().positive(), expectedRevision: z.number().int().positive() }).strict();
const museQualificationIdentitySchema = z.object({ bindingId: z.uuid(), qualificationId: z.uuid() }).strict();
const museManagementErrors = { 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable };
registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/muse-invitations", tags: ["agents"],
  summary: "Resume the signed-in operator's unfinished personal Muse invitation",
  responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/muse-invitations", tags: ["agents"],
  summary: "Create or resume a personal Muse invitation with company hiring approvals",
  body: z.object({ name: z.string().trim().min(1).max(100), role: z.string().trim().min(1).max(100) }).strict(),
  responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "get", path: museBindingPath, tags: ["agents"],
  summary: "Read personal Muse connection, receiver, verified reply, and stop health",
  responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: museBindingPath, tags: ["agents"],
  summary: "Create a short-lived single-use personal Muse pairing ticket",
  body: z.object({ replaceBindingId: z.uuid().optional(), expectedRevision: z.number().int().positive().optional() }).strict(),
  responses: { 201: r.ok(z.object({ bindingId: z.uuid(), generation: z.number().int().positive(), revision: z.number().int().positive(),
    ticket: z.string(), expiresAt: z.string().datetime(), setupInstruction: z.string(), assetVersion: z.literal(MUSE_ASSET_VERSION) })), ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: `${museBindingPath}/verify`, tags: ["agents"],
  summary: "Queue a harmless background reply verification for the current Muse connection",
  body: museBindingIdentitySchema, responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: `${museBindingPath}/revoke`, tags: ["agents"],
  summary: "Revoke Muse authority immediately and request best-effort receiver cleanup",
  body: museBindingIdentitySchema, responses: { 204: { description: "Authority revoked; remote stopping and cleanup may remain unconfirmed" }, ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: `${museBindingPath}/attest-detector-cleanup`, tags: ["agents"],
  summary: "Record a current operator observation that the exact revoked Muse detector is absent",
  body: museDetectorCleanupAttestationSchema, responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: `${museBindingPath}/attest-stop`, tags: ["agents"],
  summary: "Record operator confirmation that the exact remote Muse work boundary stopped",
  body: z.object({ boundary: museStopBoundarySchema, expectedRevision: z.number().int().positive(), workerStopped: z.literal(true) }).strict(),
  responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "post", path: `${museBindingPath}/qualification`, tags: ["agents"],
  summary: "Begin a bounded 24-hour personal Muse qualification with an immutable deadline",
  body: museQualificationIdentitySchema.extend({ generation: z.number().int().positive(), expectedRevision: z.number().int().positive() }).strict(),
  responses: { 201: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "get", path: `${museBindingPath}/qualification`, tags: ["agents"],
  summary: "Read retained receiver and native assignment qualification evidence",
  query: museQualificationIdentitySchema, responses: { 200: r.ok(), ...museManagementErrors },
});
registerCurrentRoute({
  method: "delete", path: `${museBindingPath}/qualification`, tags: ["agents"],
  summary: "Stop the exact qualification and revoke its authority",
  body: museQualificationIdentitySchema, responses: { 204: { description: "Qualification stopped and authority fenced; remote stopping may remain unconfirmed" }, ...museManagementErrors },
});

const dotInvitationResponseSchema = z.object({
  agent: z.object({ id: z.string().uuid(), name: z.string(), status: z.string() }),
  approvalId: z.string().uuid().nullable(),
  binding: z.object({
    id: z.string().uuid(), status: z.string(), connected: z.boolean(),
    subscriptionVerified: z.boolean(), hasPendingChallenge: z.boolean(),
    pairingExpiresAt: z.string().datetime().nullable(), challengeExpiresAt: z.string().datetime().nullable(),
  }).nullable(),
});
registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/dot-invitations", tags: ["agents"],
  summary: "Resume the signed-in operator's unfinished Dot invitation",
  responses: { 200: r.ok(dotInvitationResponseSchema.nullable()), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/dot-invitations", tags: ["agents"],
  summary: "Create or resume a Dot invitation with company hire approval gates",
  body: z.object({}).strict(),
  responses: { 200: r.ok(dotInvitationResponseSchema), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/agents/{agentId}/dot-binding", tags: ["agents"],
  summary: "Read the experimental Dot agent connection and event readiness",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/dot-binding", tags: ["agents"],
  summary: "Create a one-use Dot pairing code as a company operator",
  body: z.object({ dotUrl: z.string().max(2048).optional(), replaceBindingId: z.string().uuid().optional() }).strict(),
  responses: { 201: r.ok(z.object({ bindingId: z.string().uuid(), pairingCode: z.string(), expiresAt: z.string().datetime(), instructions: z.string() })),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/dot-binding/event-test", tags: ["agents"],
  summary: "Request a harmless Dot readiness challenge as a company operator",
  body: z.object({ bindingId: z.string().uuid().optional() }).strict(),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "delete", path: "/api/companies/{companyId}/agents/{agentId}/dot-binding", tags: ["agents"],
  summary: "Revoke a Dot connection and fence its active Paperclip assignments",
  responses: { 204: { description: "Dot connection revoked; external stop is unconfirmed" },
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/grok-invitations", tags: ["agents"],
  summary: "Resume this operator's unfinished Grok Bot setup",
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/grok-invitations", tags: ["agents"],
  summary: "Create Grok Bot agent setup under normal hire approval gates",
  body: createGrokInvitationSchema,
  responses: { 201: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "get", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding", tags: ["agents"],
  summary: "Read Grok connection health and visible task activity",
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding", tags: ["agents"],
  summary: "Create a one-use Grok agent browser pairing code",
  body: pairGrokBindingSchema,
  responses: { 201: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "put", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding/routine", tags: ["agents"],
  summary: "Store encrypted Grok routine credentials under the current configuration revision",
  body: configureGrokRoutineSchema,
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding/verify", tags: ["agents"],
  summary: "Verify routine delivery and authenticated agent reply",
  body: verifyGrokRoutineSchema,
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding/retry", tags: ["agents"],
  summary: "Explicitly retry a confirmed rejected routine delivery",
  body: retryGrokDeliverySchema,
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding/stop", tags: ["agents"],
  summary: "Revoke Paperclip work-session authority without confirming remote termination",
  body: stopGrokWorkSchema,
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding/recover", tags: ["agents"],
  summary: "Record remote inspection and require fresh verification",
  body: recoverGrokRoutineSchema,
  responses: { 200: r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "delete", path: "/api/companies/{companyId}/agents/{agentId}/grok-binding", tags: ["agents"],
  summary: "Disconnect the Grok agent and fence its work sessions",
  responses: { 204: { description: "Grok agent authority revoked; remote execution is unconfirmed" },
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "get", path: "/api/mcp/setup", tags: ["tool-gateway"],
  summary: "Read assistant connection setup using a human browser session",
  // Available while disabled; returns metadata only and never grants access.
  responses: {
    200: r.ok(z.object({ enabled: z.boolean(), serverUrl: z.string().url(), invitationUrl: z.string().url(), invitation: z.string() })),
    401: r.unauthorized, 403: r.forbidden, 404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get", path: "/api/mcp/requests/{id}", tags: ["tool-gateway"],
  summary: "Describe an assistant connection request and available sign-in options",
  responses: { 200: r.ok(), 404: r.notFound },
});
registerCurrentRoute({
  method: "post", path: "/api/mcp/requests/{id}/dot-pairing/preview", tags: ["tool-gateway"],
  summary: "Preview exact Dot agent access using a same-origin one-use pairing capability",
  body: z.object({ pairingCode: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }).strict(),
  responses: { 200: r.ok(), 400: r.badRequest, 403: r.forbidden, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/mcp/requests/{id}/dot-pairing", tags: ["tool-gateway"],
  summary: "Consume a same-origin one-use pairing capability and approve its exact Dot agent connection",
  body: z.object({ pairingCode: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }).strict(),
  responses: { 200: r.ok(), 400: r.badRequest, 403: r.forbidden, 409: r.conflict },
});
registerCurrentRoute({
  method: "get", path: "/api/dot-mcp/requests/{id}", tags: ["tool-gateway"],
  summary: "Describe a dedicated Dot connection request; personal requests are unavailable",
  responses: { 200: r.ok(), 404: r.notFound },
});
for (const suffix of ["/dot-pairing/preview", "/dot-pairing"]) registerCurrentRoute({
  method: "post", path: "/api/dot-mcp/requests/{id}" + suffix, tags: ["tool-gateway"],
  summary: suffix.endsWith("preview")
    ? "Preview exact Dot agent access using a same-origin one-use pairing capability"
    : "Consume a same-origin one-use pairing capability and approve its exact Dot agent connection",
  body: z.object({ pairingCode: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }).strict(),
  responses: { 200: r.ok(), 400: r.badRequest, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registerCurrentRoute({
  method: "post", path: "/api/mcp/requests/{id}/consent", tags: ["tool-gateway"],
  summary: "Approve or deny assistant access using a same-origin browser session",
  body: mcpConsentSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "get", path: "/api/mcp/device", tags: ["tool-gateway"],
  summary: "Describe a device approval request without revealing unauthenticated organization data",
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound },
});
registerCurrentRoute({
  method: "post", path: "/api/mcp/device/consent", tags: ["tool-gateway"],
  summary: "Approve or deny a device request using a same-origin human browser session",
  body: mcpConsentSchema.extend({ userCode: z.string().min(8).max(12) }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});
registerCurrentRoute({
  method: "get", path: "/api/mcp/connections", tags: ["tool-gateway"],
  summary: "List the signed-in person's assistant connections",
  responses: { 200: r.ok(), 401: r.unauthorized },
});
registerCurrentRoute({
  method: "delete", path: "/api/mcp/connections/{id}", tags: ["tool-gateway"],
  summary: "Revoke an assistant connection using a same-origin browser session",
  responses: { 204: { description: "Connection revoked" }, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/gateways/{gatewayId}/mcp",
  tags: ["tool-gateway"],
  summary: "Describe a named MCP gateway endpoint",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/gateways/{gatewayId}/mcp",
  tags: ["tool-gateway"],
  summary: "Handle named MCP gateway protocol requests",
  body: mcpGatewayProtocolSchema,
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: r.ok(),
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/sessions",
  tags: ["tool-gateway"],
  summary: "Create a tool gateway session",
  body: toolGatewaySessionSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/sessions/{sessionId}/revoke",
  tags: ["tool-gateway"],
  summary: "Revoke a tool gateway session",
  body: toolGatewayCompanyQuerySchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/tools",
  tags: ["tool-gateway"],
  summary: "List tools available to a gateway session",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/tools/call",
  tags: ["tool-gateway"],
  summary: "Execute a tool through the gateway",
  body: toolGatewayCallSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/action-requests/{id}/approve",
  tags: ["tool-gateway"],
  summary: "Approve a deferred tool gateway action request",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/action-requests/{id}/decline",
  tags: ["tool-gateway"],
  summary: "Decline a deferred tool gateway action request",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/runtime-slots",
  tags: ["tool-gateway"],
  summary: "List gateway runtime slots",
  query: toolGatewayCompanyQuerySchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/runtime-slots/{slotId}/stop",
  tags: ["tool-gateway"],
  summary: "Stop a gateway runtime slot",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/runtime-slots/{slotId}/restart",
  tags: ["tool-gateway"],
  summary: "Restart a gateway runtime slot",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/audit",
  tags: ["tool-gateway"],
  summary: "List tool gateway audit events",
  query: z.object({
    companyId: z.string().optional(),
    limit: z.number().int().positive().optional(),
    app: z.string().optional(),
    agent: z.string().optional(),
    outcome: z.string().optional(),
    window: z.enum(["1h", "24h", "7d", "30d"]).optional(),
    search: z.string().optional(),
    cursor: z.string().optional(),
  }),
});

// Every experimental REST route remains discoverable while its runtime feature
// flag and actor checks stay authoritative. Shared validators prevent drift.
// OpenAPI 3.0 cannot represent the shared validator's conditional refinement.
// Derive separate creation/existing branches so discovery marks workflow text
// required for case.create without requiring it for ordinary phase transfers.
const caseHandoffApiBodySchema = z.union([
  agentCaseHandoffSchema.safeExtend({ case: agentCaseHandoffSchema.shape.case.options[1], workflow_document_text: caseWorkflowDocumentTextSchema }),
  agentCaseHandoffSchema.safeExtend({ case: agentCaseHandoffSchema.shape.case.options[1], workflowId: z.string().uuid() }),
  agentCaseHandoffSchema.safeExtend({ case: agentCaseHandoffSchema.shape.case.options[0] }),
  doneCaseHandoffSchema,
]);
registry.registerPath({ method: "post", path: "/api/companies/{companyId}/case-handoffs", tags: ["Cases"],
  summary: "Start or hand off a case using its primary task",
  description: "Requires enableCases and standard work mode. Kickoff requires either workflowId or workflow_document_text. Workflows are reusable name-and-prompt definitions; phases are free text. On later agent handoffs, omit workflowId to preserve instructions, supply an ID to adopt its latest prompt (including refresh of the current ID), or null to detach while keeping instructions. Acceptance snapshots the selected prompt. Transfer applies workflow, phase and task-document revision together after outgoing execution settles; a document revision conflict holds the handoff for recovery. Workflow and other initial document bodies together must total at most 200000 characters. Inline callers remain supported. Current company, case, task assignment, source-trust and run authority apply. Reuses the primary task; self-handoffs also yield. An idempotent replay returns the existing authorized receipt.",
  request: { params: z.object({ companyId: z.string().uuid() }), body: jsonBody(caseHandoffApiBodySchema) },
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden,
    404: r.notFound, 409: r.conflict, 422: r.unprocessable } });
registry.registerPath({ method: "get", path: "/api/cases/{caseId}/handoffs", tags: ["Cases"],
  summary: "Read a standalone case's handoff history", description: "Requires enableCases and access to all retained case permission sources.",
  request: { params: z.object({ caseId: z.string().uuid() }), query: z.object({ limit: z.coerce.number().int().min(1).max(100).optional(),
    before: z.iso.datetime().optional(), cursor: z.string().max(400).optional() }) }, responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound } });
for (const action of ["retry", "cancel"] as const) registry.registerPath({ method: "post", path: `/api/cases/{caseId}/handoffs/{handoffId}/${action}`,
  tags: ["Cases"], summary: `${action === "retry" ? "Retry" : "Cancel"} pending case handoff`,
  description: "Requires case access and ordinary task-control authority. Retry preserves the existing handoff/task identity. Cancellation remains available when enableCases is disabled; it prevents delivery and does not undo an applied assignment.",
  request: { params: z.object({ caseId: z.string().uuid(), handoffId: z.string().uuid() }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict } });

for (const [method, path, body, summary] of [
  ["get", "/api/companies/{companyId}/workflows", undefined, "List reusable workflow metadata"],
  ["post", "/api/companies/{companyId}/workflows", createWorkflowSchema, "Create a reusable workflow"],
  ["get", "/api/workflows/{id}", undefined, "Read a reusable workflow and its Markdown prompt"],
  ["patch", "/api/workflows/{id}", updateWorkflowSchema, "Update a reusable workflow for future adoptions"],
] as const) registry.registerPath({ method, path, tags: ["Cases"], summary,
  description: "Requires enableCases and company access. Definitions are company-shared. Writes enforce the current agent run fence and source-trust policy. Editing a definition does not change existing case task documents. Individual reads return an ETag containing a SHA-256 content fingerprint; pass it without quotes or the optional W/ prefix as snapshot to reject a changed definition with 409.",
  request: { params: path.includes("{companyId}") ? z.object({ companyId: z.string().uuid() }) : z.object({ id: z.string().uuid() }),
    ...(body ? { body: jsonBody(body) } : {}), ...(method === "get" ? { query: path.includes("{companyId}") ? listWorkflowsSchema : readWorkflowQuerySchema } : {}) },
  responses: { [method === "post" ? 201 : 200]: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict } });

for (const [method, path, body] of experimentalApiPaths) {
  const query = experimentalApiQueries[`${method.toUpperCase()} ${path}`];
  const metadata = experimentalApiMetadata[`${method.toUpperCase()} ${path}`];
  registry.registerPath({
    method,
    path,
    tags: ["Experimental"],
    summary: `${method.toUpperCase()} ${path
      .replace(/\{[^}]+\}/g, "")
      .replace(/\/api\//, "")
      .replaceAll("/", " ")}`,
    description:
      "Experimental API; the corresponding instance feature must be enabled. Existing route authorization applies.",
    request: {
      params: z.object(
        Object.fromEntries(
          [...path.matchAll(/\{([^}]+)\}/g)].map((match) => [
            match[1],
            z.string(),
          ]),
        ),
      ),
      ...(query ? { query } : {}),
      ...(path === "/api/cases/{id}/attachments"
        ? {
            body: {
              required: true,
              content: {
                "multipart/form-data": {
                  schema: {
                    type: "object",
                    required: ["file"],
                    properties: { file: { type: "string", format: "binary" } },
                  },
                },
              },
            },
          }
        : body
          ? {
              body: {
                required: true,
                content: { "application/json": { schema: body } },
              },
            }
          : {}),
    },
    responses: {
      ...Object.fromEntries(
        (metadata?.successStatuses ?? [200]).map((status) => [
          status,
          responses.ok(),
        ]),
      ),
      400: responses.badRequest,
      403: responses.forbidden,
      404: responses.notFound,
    },
  });
}

// ─── Spec builder ─────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildOpenApiDocument(): any {
  return applyDocumentFixups({
    openapi: "3.0.0",
    info: {
      title: "Paperclip API",
      version: "1.0.0",
      description: "REST API for the Paperclip AI agent management platform",
    },
    servers: [{ url: "/" }],
    components: registry.buildComponents(),
    paths: registry.buildPaths(),
  });
}

export const buildOpenApiSpec = buildOpenApiDocument;

export function openApiRoutes() {
  const router = Router();
  router.get("/openapi.json", (_req, res) => {
    res.json(buildOpenApiDocument());
  });
  return router;
}

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local",
  tags: ["ai-connections"],
  summary: "Verify and save an owned local subscription sign-in",
  body: localAiConnectionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local/attempts",
  tags: ["ai-connections"], summary: "Prepare an isolated local subscription sign-in",
  body: localAiLoginStartSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/ai-connections/local/attempts/{sessionId}",
  tags: ["ai-connections"], summary: "Cancel an owned local subscription sign-in",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local/check",
  tags: ["ai-connections"], summary: "Check an owned local subscription sign-in without saving a connection",
  body: localAiConnectionSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local/attempts/{sessionId}/code",
  tags: ["ai-connections"], summary: "Submit the browser code for an owned local Claude sign-in",
  body: z.object({ browserCode: browserCodeSchema }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

for (const [method, path, summary] of [
  ["get", "/api/companies/{companyId}/skill-sources", "List GitHub skill sources"],
  ["get", "/api/companies/{companyId}/skill-sources/project-repositories", "List accessible project repositories and skill import status"],
  ["post", "/api/companies/{companyId}/skill-sources/adopt-project", "Import all skills from an accessible project repository"],
  ["patch", "/api/companies/{companyId}/skill-sources/{sourceId}/settings", "Set automatic skill updates and authorized refresh connection"],
  ["get", "/api/companies/{companyId}/skill-sources/{sourceId}/branches", "List authorized repository branches, including the default branch"],
  ["get", "/api/companies/{companyId}/skill-sources/repositories", "Browse authorized GitHub repositories for skills"],
  ["get", "/api/companies/{companyId}/skill-sources/{sourceId}", "Get a skill source and entries"],
  ["post", "/api/companies/{companyId}/skill-sources/discover", "Discover and validate repository skills"],
  ["post", "/api/companies/{companyId}/skill-sources/preview", "Preview an audited skill package file at an immutable commit"],
  ["post", "/api/companies/{companyId}/skill-sources", "Import a GitHub skill source"],
  ["patch", "/api/companies/{companyId}/skill-sources/{sourceId}", "Save skill source selection and connection"],
  ["post", "/api/companies/{companyId}/skill-sources/{sourceId}/refresh", "Refresh installed source skills"],
  ["delete", "/api/companies/{companyId}/skill-sources/{sourceId}", "Disconnect a skill source and retain installed skills"],
] as const) registerCurrentRoute({
  method, path, tags: ["skills"], summary,
  ...(method === "get" && path.endsWith("/branches") ? { query: skillSourceBranchesQuerySchema }
    : method === "patch" && path.endsWith("/settings") ? { body: skillSourceSettingsSchema }
    : method === "post" && path.endsWith("/adopt-project") ? { body: projectSkillSourceAdoptSchema }
    : method === "patch" ? { body: skillSourceSelectionSchema }
    : method === "post" && path.endsWith("/discover") ? { body: skillSourceDiscoverySchema }
    : method === "post" && path.endsWith("/preview") ? { body: skillSourcePreviewSchema }
    : method === "post" && path.endsWith("/skill-sources") ? { body: skillSourceCreateSchema } : {}),
  responses: {
    [path.endsWith("/adopt-project") ? 202 : method === "post" && path.endsWith("/skill-sources") ? 201 : 200]: path.endsWith("/discover") ? {
      description: "JSON discovery by default. Accept: application/x-ndjson streams progress (phase, measured Git download percentages, and package/file counts), candidate metadata, then complete with discovery. An error event terminates a failed scan; partial candidates cannot be imported. Disconnecting cancels further provider reads.",
      content: { "application/json": { schema: z.unknown() }, "application/x-ndjson": { schema: z.string() } },
    } : r.ok(),
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden,
    404: r.notFound, 409: r.conflict, 422: r.unprocessable,
  },
});

// ─── Fork: rooms, decisions, roadmap and releases, creative work, agent work,
// agent permissions and password reset links ───────────────────────────────
//
// routes/departments.ts, release-work.ts, releases.ts, agent-work.ts,
// agent-integrations.ts and password-reset-links.ts. Operator guide:
// doc/departments.md (password reset links: doc/password-reset-links.md).
// Success bodies are named after their packages/shared types. The board-only
// and public operations among these are listed in the sets near the top of
// this file (`// Fork:` entries); the others are open to board users and to
// agents of the company, under each route's own checks. Refusals that people
// read keep the stored Turkish `error` text and add a stable `code`, with
// `details.params` when the text names something, so the UI can word them in
// the viewer's language.

/** 404 `not_found`; `reason` says what answers it. */
const forkNotFound = (reason: string) => codedError(`Not found. \`not_found\`: ${reason}`, ["not_found"]);

/** Coded refusals whose `details` carry `params` (and, for release-work refusals, an English `hint`). */
function paramsCodedError(description: string, ...codes: [string, ...string[]]): OpenApiResponse {
  const variant = (code: string): CodedErrorVariant => [
    code,
    z.object({
      code: z.literal(code),
      params: z.record(z.string(), z.unknown()).optional(),
      hint: z.string().optional(),
    }),
  ];
  const [first, ...rest] = codes;
  return codedError(description, variant(first), ...rest.map(variant));
}

/**
 * The object a `z.preprocess(...)` body schema checks. The converter reads a
 * pipe's input, which for a preprocess step is the transform, not the fields.
 */
function preprocessedBody(schema: z.ZodTypeAny): z.ZodTypeAny {
  const def = zodDef(schema);
  return def.type === "pipe" && zodTypeName(def.in as z.ZodTypeAny) === "transform" ? (def.out as z.ZodTypeAny) : schema;
}

/** Like `registerForkRoute`, for a request whose JSON body may be left out entirely. */
function registerForkRouteOptionalBody(input: Parameters<typeof registerForkRoute>[0] & { body: z.ZodTypeAny }) {
  const params = paramsSchemaFromPath(input.path);
  registry.registerPath({
    method: input.method,
    path: input.path,
    tags: input.tags,
    summary: input.summary,
    description: input.description,
    request: {
      ...(params ? { params } : {}),
      body: { content: { "application/json": { schema: input.body } }, required: false },
    },
    responses: input.responses,
  });
}

const forkCompanyNotFound = forkNotFound("a malformed or unknown company id.");
const forkInvalidIdFilter = codedError("Bad request. `invalid_id`: a malformed id filter.", ["invalid_id"]);
const forkTaskWriteForbidden = codedError(
  "Forbidden. `issue_write_denied`: the caller may not change the task, as on the task routes. " +
    "`issue_write_assignee_run_lock`: another agent's run works on the task now; change it after that run ends.",
  ["issue_write_denied"],
  ["issue_write_assignee_run_lock"],
);
/** The release-work refusals of a task update (`details.params` names the tasks the caller may read). */
const releaseWaitRefusal = paramsCodedError(
  "Unprocessable. `release_wait_is_not_blocked`: a task of a release waits for a task of the same release; " +
    "finished work is done, not blocked, and keeps its release tag (`details.params.release`, `blockers` or " +
    "`waiting`, `hiddenCount`; `link: true` on the link path). `blocked_needs_wait`: `blocked` names no blocker, " +
    "pending question, unblock owner or `waitReason`. `wait_reason_requires_blocked`: a `waitReason` on a task " +
    "that is not blocked. `wait_reason_needs_blocker`: a `task` wait without a blocking task. " +
    "`wait_person_not_member`: `waitingOnUserId` is not an active member of the company.",
  "release_wait_is_not_blocked",
  "blocked_needs_wait",
  "wait_reason_requires_blocked",
  "wait_reason_needs_blocker",
  "wait_person_not_member",
);

// Rooms (departments) and the Decision Center

const roomNotFound = forkNotFound("a malformed or unknown id, or a room of another company.");
const roomAdminForbidden = (what: string) =>
  because(r.forbidden, `${what} is for company owners and admins (and instance admins); members and agents get 403`);
// Fork (owner decision 2026-12-03): a room's Sorumlu (an active decider who is not a viewer) manages that room too.
const roomManagerForbidden = (what: string, extra = "") =>
  codedError(
    `Forbidden. ${what} is for company owners and admins (and instance admins) and the room's Sorumlu; others and ` +
      `agents get 403 \`room_manage_forbidden\`.${extra}`,
    ["room_manage_forbidden"],
    ["room_agent_in_other_room", z.object({ code: z.literal("room_agent_in_other_room"), params: z.record(z.string(), z.unknown()) })],
    ["room_project_in_other_room", z.object({ code: z.literal("room_project_in_other_room"), params: z.record(z.string(), z.unknown()) })],
  );
const roomManagerRuleCodes = codedError(
  "Unprocessable. The agent tree rule of rooms: `room_agent_manager_outside_room` (an agent of a room reports to " +
    "someone in its room), `room_agent_manager_required` (only while the room has no manager agent may it report " +
    "to nobody), `room_lead_manager_not_lead` (a room's manager agent reports to another room's manager agent or to " +
    "nobody); `details.params` names the agent and the room. A reporting loop is refused too.",
  ["room_agent_manager_outside_room", z.object({ code: z.literal("room_agent_manager_outside_room"), params: z.record(z.string(), z.unknown()) })],
  ["room_agent_manager_required", z.object({ code: z.literal("room_agent_manager_required"), params: z.record(z.string(), z.unknown()) })],
  ["room_lead_manager_not_lead", z.object({ code: z.literal("room_lead_manager_not_lead"), params: z.record(z.string(), z.unknown()) })],
);
const standingRuleForbidden = because(
  r.forbidden,
  "only the room's deciders and company owners and admins (board users) change its standing rules; agents get 403",
);

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/departments",
  tags: ["departments"],
  summary: "List the company's rooms",
  description:
    "Board users and agents of the company. `enabled` is false while the company has no rooms; decisions are then " +
    "not routed and Paperclip behaves as upstream. Each room lists its people (`decider` or `member`), agents, " +
    "products, decision categories, the standing rules its agents follow and its stats; `categoryRoutes` maps each " +
    "routed decision category to its room. A room's `stats.openTasks` counts the room's open tasks as its open work " +
    "and waits read them: of its products, of its agents, and linked to its open releases and campaigns (every " +
    "campaign for the room that decides marketing). Once the company has rooms, `totals` (`runningAgents`, " +
    "`pendingDecisions`, `doneLast24h`, `openTasks`) counts each agent, decision and task once. Tasks the caller may " +
    "not read (private tasks) are not counted, and hidden tasks and chats are not work. Board users also get " +
    "each room's switched-off rules in `archivedStandingRules`; agents get the active `standingRules` only.",
  responses: { 200: sharedBody("DepartmentsResponse"), 401: r.unauthorized, 403: r.forbidden, 404: forkCompanyNotFound },
});

registerForkRoute({
  method: "get",
  path: "/api/organization-presets",
  tags: ["departments"],
  summary: "List the organization presets",
  description:
    "Any signed-in board user or agent. Ready-made room layouts (rooms, colours and the decision categories each " +
    "room decides) that `POST /api/companies/{companyId}/departments/setup` applies.",
  responses: { 200: sharedBody("typeof ORGANIZATION_PRESETS"), 401: r.unauthorized },
});

// Fork (room setup): refusals of Settings › Odalar; each carries a stable `code` (and `details.params`).
const agentLeadsOtherRoomText =
  "`agent_leads_other_room`: the agent leads another active room (`details.params`: `agentId`, `agentName`, " +
  "`departmentId`, `departmentName`); an agent works in one room, so choose another lead there first.";
const agentLeadsOtherRoom = (extra = "") =>
  extra
    ? paramsCodedError(`Conflict. ${agentLeadsOtherRoomText}${extra}`, "agent_leads_other_room", "department_key_taken")
    : paramsCodedError(`Conflict. ${agentLeadsOtherRoomText}`, "agent_leads_other_room");
const departmentNotEmpty = codedError(
  "Conflict. `department_not_empty`: the room still decides decision types or holds agents, products, open releases or " +
    "campaigns, open tasks or pending decisions; `details.blockers` (`DepartmentArchiveBlockers`) says what to move first.",
  [
    "department_not_empty",
    z.object({
      code: z.literal("department_not_empty"),
      blockers: z.object({
        categories: z.array(z.string()),
        agents: z.array(z.object({ id: z.string(), name: z.string() })),
        projects: z.array(z.object({ id: z.string(), name: z.string() })),
        roadmapItems: z.array(z.object({ id: z.string(), kind: z.string(), title: z.string() })),
        openTasks: z.number().int(),
        pendingDecisions: z.number().int(),
      }),
    }),
  ],
);

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/departments",
  tags: ["departments"],
  summary: "Create a room",
  description:
    "Company owners and admins. `key` is the room's stable address (`/rooms/<key>`) and is unique in the company; " +
    "left out, it is made from the name (\"Müşteri hizmetleri\" → `musteri-hizmetleri`, then `-2`, `-3`… when taken). " +
    "Without `sortOrder` the room goes after the last one. A lead agent also works in the room (it leaves any other " +
    "room). Activity: `department.created` (with `leadMovedFromDepartmentId` when the lead left a room).",
  body: createDepartmentSchema,
  responses: {
    201: sharedBody("Department", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomAdminForbidden("Creating a room"),
    404: forkCompanyNotFound,
    409: agentLeadsOtherRoom(" `department_key_taken`: a room of the company (archived ones too) has this key."),
    422: codedError(
      "Unprocessable. `agent_not_in_company`: the lead agent is not an agent of this company.",
      ["agent_not_in_company"],
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/departments/setup-preview",
  tags: ["departments"],
  summary: "Preview what applying a preset would do",
  description:
    "Board users of the company; agents get 403. Read-only: which preset rooms would be created (`state: new`), kept " +
    "as they are (`active`, with their name, colour and people) or opened again (`archived`), which decision types " +
    "would leave a room the company has now (`categoryMoves`), who would decide each type right after (a room " +
    "without people: the company owners), and the fixed answer times. `preset` defaults to `app_company` " +
    "(`GET /api/organization-presets` lists them).",
  query: z.object({ preset: z.string().optional() }),
  responses: {
    200: sharedBody("OrganizationSetupPreview"),
    400: codedError("Bad request. `invalid_query`: an unknown preset (`details.params.presets` lists the known ones).", [
      "invalid_query",
    ]),
    401: r.unauthorized,
    403: because(r.forbidden, "agents, and callers of another company"),
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/departments/settings",
  tags: ["departments"],
  summary: "Read who decides each decision type",
  description:
    "Board users of the company; agents get 403. `routing` has one row per decision type: its room and who decides it " +
    "(`decidedBy`: `room` when the room has deciders, `owners` when it has none so the company owners decide, " +
    "`unrouted` when no room owns the type: then the asking agent's room decides, else the room of the task's " +
    "product, else the owners). Deciders who left the company or whose company role is `viewer` do not count, as for " +
    "the router: they are listed in the row's `skippedDeciders` (`reason`: `left` or `cannot_decide`), and " +
    "`skippedRoomPeople` names every such person of an active room (a member counts only as `left`). `owners` are the " +
    "active company owners, `timing` the fixed answer and escalation hours (not stored per room), " +
    "`archivedDepartments` the archived rooms (newest first) and `canManage` whether the caller may change the rooms " +
    "(company owners and admins, instance admins, the local board). `memberRoles` (each active person's company role) " +
    "is sent only when `canManage`, and is empty otherwise.",
  responses: {
    200: sharedBody("DepartmentSettingsResponse"),
    401: r.unauthorized,
    403: because(r.forbidden, "agents, and callers of another company"),
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/departments/order",
  tags: ["departments"],
  summary: "Order the rooms",
  description:
    "Company owners and admins. `departmentIds` names every active room of the company once, in the new order; their " +
    "`sortOrder` becomes 0, 10, 20… The answer is the room list. Activity: `department.reordered` (with " +
    "`previousDepartmentIds`), not written when the order did not change.",
  body: reorderDepartmentsSchema,
  responses: {
    200: sharedBody("DepartmentsResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomAdminForbidden("Ordering the rooms"),
    404: forkCompanyNotFound,
    409: paramsCodedError(
      "Conflict. `room_order_stale`: the list misses an active room or names one that is not an active room of this " +
        "company (`details.params.missing`, `unknown`); read the rooms again.",
      "room_order_stale",
    ),
    422: codedError("Unprocessable. `room_order_invalid`: a room is listed twice.", ["room_order_invalid"]),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/departments/{id}/categories",
  tags: ["departments"],
  summary: "Set the decision types a room decides",
  description:
    "Company owners and admins. Replaces the room's decision types. Each type belongs to one room, so a listed type " +
    "held by another room moves here, and a type the room no longer lists has no room (its questions then go to the " +
    "asking agent's room, else the product's room, else the company owners). The answer is the room list. Activity: " +
    "`department.categories_set` (`added`, `removed`, `moved` with the room each type left), written only when " +
    "something changed.",
  body: setDepartmentCategoriesSchema,
  responses: {
    200: sharedBody("DepartmentsResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomAdminForbidden("Routing decisions"),
    404: roomNotFound,
    409: codedError("Conflict. `department_archived`: the room is archived; open it again first.", ["department_archived"]),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/departments/{id}/archive-blockers",
  tags: ["departments"],
  summary: "Read what a room still holds",
  description:
    "Company owners and admins. Read-only: what stops archiving the room now (`DepartmentArchiveBlockers`: its " +
    "decision types, agents, products, open releases and campaigns, open tasks the caller may read and pending " +
    "decisions), the list `POST /api/departments/{id}/archive` checks. The settings page shows it before it offers to " +
    "archive anyway.",
  responses: {
    200: sharedBody("DepartmentArchiveBlockers"),
    401: r.unauthorized,
    403: roomAdminForbidden("Reading what blocks an archive"),
    404: roomNotFound,
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/departments/{id}/archive",
  tags: ["departments"],
  summary: "Archive a room",
  description:
    "Company owners and admins. Archives an empty room; otherwise 409 `department_not_empty` says what " +
    "is still in it. `force: true` archives it anyway: its decision types then have no room (`releasedCategories`), " +
    "its agents and products stay attached and come back when the room is opened again (`PATCH` with " +
    "`archived: false`), and its pending decisions stay with their deciders. A room archived already is left as it " +
    "is. Activity: `department.archived` (`forced`, `releasedCategories`, `blockers`).",
  body: archiveDepartmentSchema,
  responses: {
    200: sharedBody("DepartmentArchiveResult"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomAdminForbidden("Archiving a room"),
    404: roomNotFound,
    409: departmentNotEmpty,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/departments/setup",
  tags: ["departments"],
  summary: "Apply an organization preset",
  description:
    "Company owners and admins. Creates the preset's rooms (a room with the same key is kept, and restored when " +
    "archived), routes the preset's decision categories to them, replaces the people of the rooms named in `people` " +
    "and makes each of `leads` the lead agent of its room. Safe to run again. The answer is the room list as " +
    "`GET /api/companies/{companyId}/departments` gives it to a board user, switched-off rules included. Activity: " +
    "`department.preset_applied`.",
  body: applyOrganizationPresetSchema,
  responses: {
    200: sharedBody("DepartmentsResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomAdminForbidden("Applying a preset"),
    404: forkCompanyNotFound,
    422: because(
      r.unprocessable,
      "an unknown preset, a room key that is not in the preset, a person who is not an active member, or an agent of another company",
    ),
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/departments/{id}",
  tags: ["departments"],
  summary: "Change a room",
  description:
    "Company owners and admins: name, key, description, colour, lead agent, order or `archived`. Fork (2026-12-03): " +
    "the room's Sorumlu changes its name, description, colour and lead agent (an agent of this room or of no room, " +
    "else 403 `room_agent_in_other_room`); key, order and `archived` stay with owners and admins. A new lead agent " +
    "also works in the room (it leaves any other room) and brings its manager changes: it takes the previous lead's " +
    "manager when that fits the agent tree rule, the previous lead reports to it, and lead agents of other rooms that " +
    "reported to the previous lead report to it. `archived: true` archives only an empty room (409 " +
    "`department_not_empty`; `POST /api/departments/{id}/archive` can force it); `archived: false` opens it again, " +
    "without a lead that now leads or works in another room. Activity: `department.updated` (with `leadMovedFromDepartmentId`, " +
    "`leadCleared` or `managerChanges` when that happened), not written when no field changes.",
  body: updateDepartmentSchema,
  responses: {
    200: sharedBody("Department"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomManagerForbidden("Changing a room"),
    404: roomNotFound,
    409: codedError(
      "Conflict. `department_key_taken`: another room has this key. `agent_leads_other_room`: the new lead leads " +
        "another active room (`details.params`). `department_not_empty`: `archived: true` for a room that still holds " +
        "work (`details.blockers`).",
      ["department_key_taken"],
      ["agent_leads_other_room", z.object({ code: z.literal("agent_leads_other_room"), params: z.record(z.string(), z.unknown()) })],
      ["department_not_empty", z.object({ code: z.literal("department_not_empty"), blockers: z.record(z.string(), z.unknown()) })],
    ),
    422: codedError(
      "Unprocessable. `agent_not_in_company`: the lead agent is not an agent of this company.",
      ["agent_not_in_company"],
    ),
  },
});

// Fork: reads that name tasks across a room, a release or the company keep upstream's company-wide boundary
// (routes/departments-read-boundary.ts).
const taskListForbidden = codedError(
  "Forbidden. A caller of another company gets 403 on a company path. `scoped_key_denied`: an agent key scoped to " +
    "one task or test (task bridge, skill test) gets no room-, release- or company-wide task list. " +
    "`task_list_access_denied`: the caller is outside upstream's company-wide read boundary (`company_scope:read`, " +
    "e.g. a low-trust agent), as for agent work and release notes.",
  ["scoped_key_denied"],
  ["task_list_access_denied"],
);

registerForkRoute({
  method: "get",
  path: "/api/departments/{id}/open-work",
  tags: ["departments"],
  summary: "List a room's open tasks by priority",
  description:
    "Board users of the company, and agents with company-wide read access. The room's open tasks (of its products, " +
    "of its agents, and linked to its open releases and campaigns; every campaign for the room that decides " +
    "marketing), each counted once, by priority, and the first five (highest priority first, then the most recently " +
    "changed); `total` equals the room's `stats.openTasks` for the same caller. Tasks the caller may not read " +
    "(private tasks) are neither listed nor counted.",
  responses: { 200: sharedBody("DepartmentOpenWork"), 401: r.unauthorized, 403: taskListForbidden, 404: roomNotFound },
});

// Fork (flow-waits): work that waits in a room's flow (plan §7.12; services/departments/flow-waits.ts).
const flowWaitsDescription =
  "`unassigned`: open tasks (backlog or todo) of the room's products or of its open releases and campaigns (as its " +
  "page lists them: assigned to the room, of its products with no room, and every campaign for the room that decides " +
  "marketing; archived, released, finished, stopped and cancelled items do not count) with no assignee. " +
  "`coordinator`: open build tasks (linked to an open release or campaign) held by the room's lead agent that have " +
  "not moved for over 24 hours. A wait starts at the later of the task's creation and its last logged assignee " +
  "change (coordinator list: assignee or status change; `sinceBasis` says which): an issue update whose receipt " +
  "shows the field changed, a hand-off or reassignment that changed hands, a checkout or release, and for the " +
  "coordinator list a reopen or the restored root of a tree restore. Comments and other edits never count; a change " +
  "with no activity row of its own (such as tasks below the root of a tree restore) is not seen. Hidden tasks and " +
  "chats are left out, and tasks the caller may not read are neither listed nor counted. Read-only.";
const flowWaitsForbidden = codedError(
  "Forbidden. A caller of another company gets 403 on the company path. `scoped_key_denied`: an agent key scoped to " +
    "one task or test (task bridge, skill test) gets no room- or company-wide task list. `flow_waits_access_denied`: " +
    "the caller is outside upstream's company-wide read boundary (`company_scope:read`, e.g. a low-trust agent), as " +
    "for agent work.",
  ["scoped_key_denied"],
  ["flow_waits_access_denied"],
);

registerForkRoute({
  method: "get",
  path: "/api/departments/{id}/flow-waits",
  tags: ["departments"],
  summary: "List a room's waiting work",
  description:
    `Board users of the company, and agents with company-wide read access. ${flowWaitsDescription} Each list gives ` +
    "its count, the start of the longest wait and the five longest waits; `limit` (1–" +
    `${DEPARTMENT_FLOW_WAIT_MAX_LIMIT}) names that many instead (the room card's "show all").`,
  query: z.object({ limit: z.number().int().min(1).max(DEPARTMENT_FLOW_WAIT_MAX_LIMIT).optional() }),
  responses: {
    200: sharedBody("DepartmentFlowWaits"),
    400: codedError(
      `Bad request. \`invalid_query\`: \`limit\` is not a whole number from 1 to ${DEPARTMENT_FLOW_WAIT_MAX_LIMIT}.`,
      ["invalid_query"],
    ),
    401: r.unauthorized,
    403: flowWaitsForbidden,
    404: roomNotFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/flow-waits",
  tags: ["departments"],
  summary: "List every room's waiting work",
  description:
    `Board users of the company, and agents with company-wide read access. The rooms' lists for the whole company, ` +
    `each task once (also when it waits in two rooms), with the longest-waiting task and every room that has one. ` +
    flowWaitsDescription,
  responses: {
    200: sharedBody("CompanyFlowWaits"),
    401: r.unauthorized,
    403: flowWaitsForbidden,
    404: forkCompanyNotFound,
  },
});

for (const [part, body, summary, replaces, refusal] of [
  [
    "members",
    setDepartmentMembersSchema,
    "Set a room's people",
    "the room's people, each a `decider` or a `member`; a person may be in several rooms. A person whose company " +
      "role is `viewer` may be a member but not a decider (a viewer cannot answer decisions)",
    "a person who is not an active member of the company (`member_not_active`, `details.params.missing`), or a " +
      "viewer as a decider (`decider_cannot_decide`, `details.params.userIds` and `names`)",
  ],
  [
    "agents",
    setDepartmentAgentsSchema,
    "Set a room's agents",
    "the room's agents; an agent sits in one room, so these leave their previous room. The room's lead agent always " +
      "stays among them (added when left out; the activity entry then has `leadKept`), and an agent that leads " +
      "another active room is refused with 409 `agent_leads_other_room`. Fork (2026-12-03): an added agent whose " +
      "manager is outside the room reports to the room's lead agent, and agents left with a manager in another room " +
      "report to their own room's lead agent (the activity entry then has `managerChanges`); the room's Sorumlu adds " +
      "only agents of no room",
    "an agent of another company (`agent_not_in_company`)",
  ],
  [
    "projects",
    setDepartmentProjectsSchema,
    "Set a room's products",
    "the room's products (projects); a product belongs to one room, so these leave their previous room; the room's " +
      "Sorumlu adds only products of no room",
    "a project of another company (`project_not_in_company`)",
  ],
] as const) {
  registerForkRoute({
    method: "put",
    path: `/api/departments/{id}/${part}`,
    tags: ["departments"],
    summary,
    description:
      `${part === "members" ? "Company owners and admins" : "Company owners and admins, and the room's Sorumlu"}. ` +
      `Replaces ${replaces}. The answer is the room as the room list shows it to a board ` +
      `user. Activity: \`department.${part}_set\` (with the previous list; agents and products also with \`added\`, ` +
      `\`removed\` and \`movedFrom\`, the rooms they left), written only when something changed.`,
    body,
    responses: {
      200: sharedBody("DepartmentSummary"),
      400: r.badRequest,
      401: r.unauthorized,
      403: part === "members" ? roomAdminForbidden("Changing a room's people") : roomManagerForbidden("Changing a room"),
      404: roomNotFound,
      ...(part === "agents" ? { 409: agentLeadsOtherRoom("") } : {}),
      422:
        part === "members"
          ? codedError(
            `Unprocessable: ${refusal}.`,
            ["member_not_active", z.object({ code: z.literal("member_not_active"), params: z.record(z.string(), z.unknown()) })],
            ["decider_cannot_decide", z.object({ code: z.literal("decider_cannot_decide"), params: z.record(z.string(), z.unknown()) })],
          )
          : because(r.unprocessable, refusal),
    },
  });
}

registerForkRoute({
  method: "put",
  path: "/api/departments/{id}/agents/{agentId}/manager",
  tags: ["departments"],
  summary: "Set who one of a room's agents reports to",
  description:
    "Fork (owner decision 2026-12-03, one place for the agent tree): company owners and admins, and the room's " +
    "Sorumlu. `reportsTo` is an agent of the same room for an ordinary agent (nobody only while the room has no lead " +
    "agent), and another active room's lead agent or nobody for the room's lead agent. The agent service then checks " +
    "the company and reporting loops. The answer is the room as the room list shows it to a board user. Activity: " +
    "`department.agent_manager_set` (with `agentId`, `reportsTo`, `previousReportsTo`), written only when it changed.",
  body: setDepartmentAgentManagerSchema,
  responses: {
    200: sharedBody("DepartmentSummary"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomManagerForbidden("Changing a room's agent tree"),
    404: codedError(
      "Not found. `not_found`: a malformed or unknown id, or a room of another company. `agent_not_in_room`: the agent " +
        "is not one of this room's agents.",
      ["not_found"],
      ["agent_not_in_room"],
    ),
    422: roomManagerRuleCodes,
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/decision-category-routes",
  tags: ["departments"],
  summary: "Set which room decides each decision category",
  description:
    "Company owners and admins. Replaces the company's category routing; each category goes to one active room. " +
    "Fork (owner decision 2026-12-03, one rule): a question goes to the Sorumlu people (deciders) of the room that " +
    "holds its category; a question without a category, a category no room holds, or a room without a Sorumlu who " +
    "can answer goes to the company owners (`decisionDepartmentKey` is still accepted and ignored). The answer is " +
    "the room list. Activity: `department.category_routes_set`.",
  body: setDecisionCategoryRoutesSchema,
  responses: {
    200: sharedBody("DepartmentsResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: roomAdminForbidden("Routing decisions"),
    404: forkCompanyNotFound,
    422: because(r.unprocessable, "a category listed twice, or a room that is not an active room of this company"),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/departments/{id}/standing-rules",
  tags: ["departments"],
  summary: "Add a standing rule to a room",
  description:
    "A decider of the room, or a company owner or admin (board users only). A standing rule is a decision the room " +
    "made once that its agents follow from then on instead of asking again. Activity: " +
    "`department.standing_rule_created`.",
  body: createDepartmentStandingRuleSchema,
  responses: {
    201: sharedBody("DepartmentStandingRule", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: standingRuleForbidden,
    404: roomNotFound,
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/department-standing-rules/{id}",
  tags: ["departments"],
  summary: "Edit, switch off or switch on a standing rule",
  description:
    "A decider of the rule's room, or a company owner or admin. `archived: true` switches the rule off (its agents " +
    "stop following it; switching it off again keeps the first time) and `archived: false` switches it back on. " +
    "Activity: `department.standing_rule_updated`, with `switchedOn` when `archived` was sent.",
  body: updateDepartmentStandingRuleSchema,
  responses: {
    200: sharedBody("DepartmentStandingRule"),
    400: r.badRequest,
    401: r.unauthorized,
    403: standingRuleForbidden,
    404: forkNotFound("a malformed or unknown id, or a rule of another company."),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-center",
  tags: ["departments"],
  summary: "List the open decisions of the company for the signed-in person",
  description:
    "Board users only; agents get 403. The company's pending questions and board approvals, each with its room, " +
    "category, short decision card, urgency, answer-by time, escalation and deciders. `view=mine` (the default) lists " +
    "the ones the viewer decides and `view=all` every open one; `counts` gives mine, all, per room (keyed by room " +
    "key) and unrouted. Questions on tasks the viewer may not read (`issueReadSqlCondition`) and approvals they may " +
    "not read (`approvalReadSqlCondition`, as the approval routes judge it) are left out and not counted. Each item " +
    "says whether the viewer may answer it where it is shown (`viewerCanAnswer`, the answer routes' rule), whether " +
    "they would answer only as the company owner (`answeringAsOwner`), carries its card's pictures and videos " +
    "(`media`, attachments of its own task, served type as the content route serves it) and a hire's agent name " +
    "(`hireAgentName`; the rest of a hire payload stays out). Answers go through the existing interaction and " +
    "approval routes, where a routed decision is answered only by its deciders or a company owner (403 " +
    "`decision_department_mismatch`, and `decision_requires_person` for agents). Decisions nobody answered in time " +
    "(48 hours, urgent 4) are escalated to the company owners. Fork (UI tour B5): `view=history` (with `days`, 1–90, " +
    "default 30; anything else 400 `invalid_query`) returns a `DecisionHistoryResponse` instead: the decisions the " +
    "viewer gave in the window (questions they resolved and approvals they decided, routed or not; replaced or " +
    "expired cards and questions in a direct chat stay out; a decision on an approval that was resubmitted or " +
    "decided again since is read from the approval routes' activity entries and has no note), newest answer first, " +
    "each with its outcome (`approved`, `rejected`, `changes_requested`, `answered`, `cancelled`), note, room, type " +
    "and task (number, title, status, assignee), the lead agent of the room that does the work (`roomLead`), and what " +
    "happened since: `lastActivityAt` (the task's last update, newest comment or newest run start since the window " +
    "began), `idleHours`, `idle` (open, no open card waiting on it, no date wait still to come, and unmoved for more " +
    "than 24 hours), `waitReason` of a blocked task, `nextDecision` (the open card the work waits on: the newest asked " +
    "after the answer, else an older one; a resubmitted approval is its own) and `followUp` (`done`, `cancelled`, " +
    "`asked_again`, `waiting_decision`, `waiting`, `idle`, `started`, `not_started`, `no_task`). `summary` counts the " +
    "viewer's approved tasks that are not finished (each task once) and how many of them are idle. Read-only; the " +
    "same task and approval privacy applies; at most 300 rows of each source are read and, when one is cut, only the " +
    "answers after the latest cut-off are listed (`truncated`: the oldest were left out). No payload is returned; " +
    "questions and notes are returned as written (no run-secret redaction). Fork (final review): `issueId` (with " +
    "`view=mine|all`) lists only that task's open questions, under the same rules, and no approvals; `counts` then " +
    "cover that task. The task page reads it to tell whether a question was routed.",
  query: z.object({
    view: z.enum(["mine", "all", "history"]).optional(),
    days: z.string().optional(),
    issueId: z.string().uuid().optional(),
  }),
  responses: {
    200: sharedBody("DecisionCenterResponse, or DecisionHistoryResponse for view=history"),
    400: codedError(
      "Bad request. `invalid_query`: `days` is not a whole number from 1 to 90 (view=history). `invalid_id`: " +
        "`issueId` is not a UUID.",
      ["invalid_query"],
      ["invalid_id"],
    ),
    401: r.unauthorized,
    403: because(r.forbidden, "agents, and board actors without a signed-in user"),
    404: forkCompanyNotFound,
  },
});

// Fork (decision detail, UI tour B4 and B7): one decision with its context (services/departments/decision-detail.ts).
registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-center/items/{subjectKind}/{subjectId}",
  tags: ["departments"],
  summary: "Get one decision with where it came from and how it got here",
  description:
    "Board users of the company, and agents with company-wide read access (as for a release's detail). " +
    "`subjectKind` is `interaction` (a question on a task) or `approval`. Read-only; open and answered decisions " +
    "alike. `item` is the Decision Center item while the decision is open (null once answered; an open " +
    "approval's item is built for that one approval); `card` is its routed card; `addressee` is the person or " +
    "agent an unrouted question is addressed to. `outcome` (null while open) is how it ended (`approved`, " +
    "`rejected`, `changes_requested`, `answered`, `expired` or `cancelled`; the last two closed without an " +
    "answer), who answered or closed it, when, the note and `answer` (the chosen options of a question card or " +
    "each item's verdict). `origin` names the task (number, title, status, product), its parent, its release " +
    "and campaign (with the version label), the creative piece or design screen it is with the version the " +
    "card asks about (`decidedVersion`), the agent that asked and that agent's room lead (ids and titles " +
    "only). `timeline`: the task created and assigned, earlier decisions on the same task with their outcomes " +
    "and notes, the card opened, the time to answer running out (`deadline_passed`), the escalation and the " +
    "answer (`answered`) or the card closing without one (`closed`), oldest first. `similar`: up to 3 answered " +
    "decisions of the same room and type from the last 60 days. `standingRules`: the room's active rules (text " +
    "only). `comments`: the task's 5 newest human comments, never an agent's message or run output. The task's " +
    "run secrets are redacted from the whole response. `delegationHint`: set when the signed-in viewer's 5 " +
    "newest answers of this room and type (last 90 days; answers that could never go to a room are left out) " +
    "were all approvals, they may write the room's standing rules (`POST /api/departments/{id}/standing-rules`) " +
    "and wrote none since; `streakStartsAt`/`streakEndsAt` give that run's oldest and newest answer. Never for " +
    "budget, pricing, legal and privacy or access and security decisions, or a question, task or card about a " +
    "store submission, a release, a deploy to production or a device test. Payloads are not returned, except " +
    "through `item` as the Decision Center returns them.",
  responses: {
    200: sharedBody("DecisionDetail"),
    401: r.unauthorized,
    403: taskListForbidden,
    404: forkNotFound(
      "a malformed company or subject id, a subject kind other than `interaction` or `approval`, an unknown " +
        "question or approval, one of another company, a question on a task the caller may not read, or an " +
        "approval the caller may not read.",
    ),
  },
});

// Fork (Kararlarım): one person's open decisions in every company where they are an active member
// (routes/my-decisions.ts). Reads only, across companies; answers go through each company's routes.
registerForkRoute({
  method: "get",
  path: "/api/me/decisions/counts",
  tags: ["departments"],
  summary: "Count the decisions waiting for me in each of my companies",
  description:
    "Board users only; agents get 403. One row per company where the signed-in person is an active member " +
    "(archived companies left out; the local board: every live company), zero rows too: `mine` (the company's " +
    "Decision Center \"for me\" count, by the same rule: a routed decision lists them as a decider; an unrouted " +
    "question is addressed to them, or to nobody and they own the company; an unrouted approval when they own " +
    "the company), `urgent` and `oldestAt`; `total` sums `mine`. Questions on tasks they may not read and " +
    "approvals they may not read are not counted. The menus read it once a minute.",
  responses: {
    200: sharedBody("MyDecisionCountsResponse"),
    401: r.unauthorized,
    403: because(r.forbidden, "agents, and board actors without a signed-in user"),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/me/decisions",
  tags: ["departments"],
  summary: "List the decisions waiting for me in every company I belong to",
  description:
    "Board users only; agents get 403. Every company of the counts above with work is read by its own Decision " +
    "Center rules (`view=mine`) with the caller's task and approval privacy: each item is that company's Decision " +
    "Center item plus `companyId` and `waitingTaskCount` (open tasks the caller may read that wait for it: its task, " +
    "an approval's linked tasks, and the tasks those block directly). `viewerCanAnswer` follows the answer routes " +
    "of the item's company; answers go through those routes and are recorded and logged in that company. `people` " +
    "(owners only) names the other members with decisions waiting in the companies the caller owns, each counted " +
    "with the caller's privacy and their own. `for=<userId>` (owners only): that member's list in the companies the " +
    "caller owns, read-only (`viewerCanAnswer` false), leaving out what either of them may not read; 403 " +
    "`my_decisions_owner_only` for a caller who owns no company, 404 when the member belongs to none of them.",
  query: z.object({ for: z.string().optional() }),
  responses: {
    200: sharedBody("MyDecisionsResponse"),
    400: codedError("Bad request. `invalid_query`: `for` is not a user id.", ["invalid_query"]),
    401: r.unauthorized,
    403: codedError(
      "Forbidden: agents and board actors without a signed-in user; `my_decisions_owner_only`: `for` from a caller " +
        "who owns no company.",
      ["my_decisions_owner_only"],
    ),
    404: forkNotFound("`for` names a person who is not an active member of any company the caller owns."),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/issues/{id}/decision-outcomes",
  tags: ["departments"],
  summary: "List how a task's routed decisions ended",
  description:
    "Board users and agents who may read the task; the task is named by its id or its key (`ABC-12`). Newest first. " +
    "`outcome` is null while the decision is open, else `approved`, `rejected` (a plain no: stop), " +
    "`changes_requested` (no: change it and ask again), `answered`, `expired` or `cancelled`. Both kinds of no look " +
    "the same on the answered question itself, so an agent reads this before it acts on a rejection.",
  responses: {
    200: sharedBody("IssueDecisionOutcomesResponse"),
    401: r.unauthorized,
    403: r.forbidden,
    404: forkNotFound("an unknown task, a task of another company, or a task the caller may not read."),
  },
});

// Fork (Talepler, 2026-12-04): the request board (routes/requests.ts, doc/plans/2026-12-04-talepler.md). People enter
// requests on a Trello-like board; the intake agent asks them, the planner opens the real tasks under the request.

const requestNotFound = forkNotFound("a malformed or unknown request id, a task that is not a request, or a request of another company or one the caller may not read.");
const requestActorForbidden = codedError(
  "Forbidden: agents, viewers, and people who neither entered the request nor own or administer the company " +
    "(`request_not_yours`).",
  ["request_not_yours"],
);

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/request-board",
  tags: ["requests"],
  summary: "Read the request board's settings",
  description:
    "Company members and the company's agents. `configured` is false until an owner or admin picks the intake agent " +
    "(Talep asistanı, receives every new request) and the planner (opens the request's tasks). `canManage`: the caller " +
    "may change them; `canCreate`: the caller may enter requests.",
  responses: { 200: sharedBody("RequestBoardSettings"), 401: r.unauthorized, 403: r.forbidden, 404: forkCompanyNotFound },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/request-board",
  tags: ["requests"],
  summary: "Pick the request board's agents",
  description:
    "Company owners and admins (and instance admins). Both agents must belong to the company and not be terminated. " +
    "Logged as `request_board.updated`.",
  body: updateRequestBoardSchema,
  responses: {
    200: sharedBody("RequestBoardSettings"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: forkCompanyNotFound,
    422: codedError("Unprocessable. `invalid_agent`: an agent of another company or a terminated one.", ["invalid_agent"]),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/requests",
  tags: ["requests"],
  summary: "Read the request board",
  description:
    "Company members and the company's agents, with the caller's task privacy. Six columns derived from each " +
    "request's state on every read: `new`, `waiting` (a question or plan approval on the request waits for the person " +
    "who entered it), `planning`, `working`, `review` (its tasks are finished; it waits for \"Tamam\") and `done` " +
    "(closed in the last 14 days). Each card names who the open items under the request wait for and whether one " +
    "waits for the caller. `include=cancelled` also lists cancelled requests.",
  query: z.object({ include: z.enum(["cancelled"]).optional() }),
  responses: { 200: sharedBody("RequestBoardResponse"), 401: r.unauthorized, 403: r.forbidden, 404: forkCompanyNotFound },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/requests/archive",
  tags: ["requests"],
  summary: "List closed requests older than the board shows",
  description: "Company members and the company's agents, with the caller's task privacy; newest first, at most 200.",
  responses: { 200: sharedBody("{ items: RequestCardSummary[] }"), 401: r.unauthorized, 403: r.forbidden, 404: forkCompanyNotFound },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/requests/counts",
  tags: ["requests"],
  summary: "Count open requests and those waiting for me",
  description: "Company members and the company's agents. The menu reads it once a minute.",
  responses: { 200: sharedBody("RequestCountsResponse"), 401: r.unauthorized, 403: r.forbidden, 404: forkCompanyNotFound },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/requests",
  tags: ["requests"],
  summary: "Enter a request",
  description:
    "Signed-in members who may write (not viewers). Opens the request as a task with origin `human_request`, assigned " +
    "to the board's intake agent, which is woken at once; the product and the wanted day stay on the request card. " +
    "Attachments go through the task's attachment route. Logged as `request.created`.",
  body: createRequestSchema,
  responses: {
    201: sharedBody("RequestDetail", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: forkCompanyNotFound,
    409: codedError(
      "Conflict. `request_board_not_set_up`: no intake agent or planner picked yet; `request_intake_terminated`: the " +
        "intake agent is terminated.",
      ["request_board_not_set_up"],
      ["request_intake_terminated"],
    ),
    422: codedError("Unprocessable. `invalid_project`: the product is not one of this company.", ["invalid_project"]),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/requests/{id}",
  tags: ["requests"],
  summary: "Read one request",
  description:
    "Company members and the company's agents, with the caller's task privacy: the card, its description, its tasks, " +
    "everything under it that waits for a person (questions, approvals, tasks a person holds), the intake agent's " +
    "`brief`, and what the caller may do (`canEdit`, `canAccept`, `canReopen`, `canCancel`).",
  responses: { 200: sharedBody("RequestDetail"), 401: r.unauthorized, 403: r.forbidden, 404: requestNotFound },
});

registerForkRoute({
  method: "patch",
  path: "/api/requests/{id}",
  tags: ["requests"],
  summary: "Edit an open request",
  description: "The person who entered it, or a company owner or admin. Logged as `request.updated`.",
  body: updateRequestSchema,
  responses: {
    200: sharedBody("RequestDetail"),
    400: r.badRequest,
    401: r.unauthorized,
    403: requestActorForbidden,
    404: requestNotFound,
    409: codedError("Conflict. `request_closed`: reopen it first.", ["request_closed"]),
    422: codedError("Unprocessable. `invalid_project`: the product is not one of this company.", ["invalid_project"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/requests/{id}/accept",
  tags: ["requests"],
  summary: "Accept a finished request (\"Tamam\")",
  description:
    "The person who entered it, or a company owner or admin, while it waits for its check (`review`). Closes it. " +
    "Logged as `request.accepted`.",
  responses: {
    200: sharedBody("RequestDetail"),
    401: r.unauthorized,
    403: requestActorForbidden,
    404: requestNotFound,
    409: codedError("Conflict. `request_not_in_review`: its tasks are not finished yet.", ["request_not_in_review"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/requests/{id}/reopen",
  tags: ["requests"],
  summary: "Send a finished or closed request back (\"Eksik var\")",
  description:
    "The person who entered it, or a company owner or admin. The note becomes the person's comment; the request goes " +
    "back to the intake agent as `todo` and wakes it. Logged as `request.reopened`.",
  body: reopenRequestSchema,
  responses: {
    200: sharedBody("RequestDetail"),
    400: r.badRequest,
    401: r.unauthorized,
    403: requestActorForbidden,
    404: requestNotFound,
    409: codedError("Conflict. `request_not_finished`: it is still being worked on.", ["request_not_finished"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/requests/{id}/cancel",
  tags: ["requests"],
  summary: "Cancel an open request",
  description:
    "The person who entered it, or a company owner or admin. Its open tasks are not touched; `openTaskCount` says how " +
    "many are still open. Logged as `request.cancelled`.",
  body: cancelRequestSchema,
  responses: {
    200: sharedBody("{ request: RequestDetail, openTaskCount: number }"),
    400: r.badRequest,
    401: r.unauthorized,
    403: requestActorForbidden,
    404: requestNotFound,
    409: codedError("Conflict. `request_closed`: it is already closed.", ["request_closed"]),
  },
});

// Roadmap: releases and campaigns, release labels and blocked-task waits

const roadmapItemNotFound = forkNotFound("a malformed or unknown id, or a release or campaign of another company.");
const roadmapLinkSchema = z.object({
  kind: z.enum(ROADMAP_ITEM_KINDS),
  id: z.string(),
  title: z.string(),
  label: z.string().nullable(),
  status: z.string(),
  summary: z.string().nullable(),
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/roadmap",
  tags: ["roadmap"],
  summary: "List releases and campaigns",
  description:
    "Board users and agents of the company. Releases and campaigns with their product, room, task counts, open " +
    "decisions and, for campaigns, the latest numbers against their targets; `archived=true` also lists archived " +
    "ones. `unassignedOpenTasks` counts, per product, the open tasks in no release, for the products of a release " +
    "or of a room; hidden tasks and personal or archived products are left out. Checklist owners read as role keys. " +
    // Fork (roadmap B2–B5): the room fallback, estimated dates and the named task lists.
    "A release without a room of its own shows its product's room (`departmentSource`: `own` or `product`), and " +
    "every item has a `schedule`: its own dates, else dates estimated from its tasks (flagged as estimates). Only " +
    "tasks the caller may read count. `include=tasks` (the roadmap page) also names, for callers with company-wide " +
    "read access, each release's tasks (`taskList`), its blocked tasks with what they wait for (`waiting`) and, " +
    "per product, the open tasks in no release (`unassignedTasks`, the first " +
    `${ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT} each); other callers (a low-trust agent, a key scoped to one task) ` +
    "get the counts only, without an error. `tz` (an IANA zone name) counts today and the estimated days in that " +
    "zone; without it, in UTC.",
  query: z.object({
    kind: z.enum(ROADMAP_ITEM_KINDS).optional(),
    projectId: z.string().uuid().optional(),
    archived: z.enum(["true"]).optional(),
    include: z.enum(["tasks"]).optional(),
    tz: z.string().optional(),
  }),
  responses: {
    200: sharedBody("RoadmapResponse"),
    400: codedError(
      "Bad request. `invalid_id`: a malformed id filter. `invalid_query`: `tz` is not an IANA time zone name.",
      ["invalid_id"],
      ["invalid_query"],
    ),
    401: r.unauthorized,
    403: r.forbidden,
    404: forkCompanyNotFound,
  },
});

// Fork (roadmap B5): "Daha fazla göster" under a product's open tasks with no release.
registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/roadmap/unassigned",
  tags: ["roadmap"],
  summary: "Page through a product's open tasks in no release",
  description:
    "Read-only. Callers with company-wide read access (board users of the company, and agents with " +
    "`company_scope:read`). The next open tasks of one product that are in no release, " +
    `${ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT} at a time from \`offset\` (0–${ROADMAP_UNASSIGNED_OFFSET_MAX}), in the ` +
    "order of the roadmap list's `unassignedTasks` (highest priority first, then the oldest). Only tasks the " +
    "caller may read; hidden tasks never show. `total` counts them all.",
  query: z.object({
    projectId: z.string().uuid(),
    offset: z.number().int().min(0).max(ROADMAP_UNASSIGNED_OFFSET_MAX).optional(),
  }),
  responses: {
    200: sharedBody("RoadmapUnassignedPage"),
    400: codedError(
      "Bad request. `invalid_query`: `projectId` is missing, or `offset` is not a whole number from 0 to " +
        `${ROADMAP_UNASSIGNED_OFFSET_MAX}. \`invalid_id\`: \`projectId\` is not a UUID.`,
      ["invalid_query"],
      ["invalid_id"],
    ),
    401: r.unauthorized,
    403: taskListForbidden,
    404: forkNotFound("a malformed or unknown company id, or a project that is not one of the company's products."),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/release-templates",
  tags: ["roadmap"],
  summary: "List the release and campaign checklist templates",
  description:
    "Any signed-in board user or agent. The default checklist per release platform (`releases`) and for campaigns " +
    "(`campaign`). Step owners are role keys (`company_owner`, `deciders`, `agents`), never a person.",
  responses: {
    200: r.ok(z.object({ releases: z.record(z.string(), z.array(z.unknown())), campaign: z.array(z.unknown()) })),
    401: r.unauthorized,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/roadmap-items",
  tags: ["roadmap"],
  summary: "Create a release or campaign",
  description:
    "Board users and agents of the company. `status` must be one of its kind's: a release is planned, in_progress, " +
    "testing, ready, in_review, released or cancelled; a campaign is idea, planned, preparing, live, measuring, " +
    "stopped, finished or cancelled. Checklist owners are stored as role keys. A release gets an issue label that " +
    "mirrors its version label (product, platform and version, such as \"Acme iOS 5.0.9\"); the label follows the " +
    "release, and the task list filters by it. Since 2026-11-30 the platform is stored even with a caller's own " +
    "checklist; a web, backend, server or panel release never takes `in_review` (App Review); " +
    "`metadata.rollout` `{ done, total, checkedAt?, source? }` records how far a release has rolled out over a fleet " +
    "(done ≤ total); `releasedOn` (YYYY-MM-DD, board users only) back-dates a release created as released. " +
    "Activity: `roadmap_item.created`.",
  body: createRoadmapItemSchema,
  responses: {
    201: sharedBody("RoadmapItem", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: because(r.forbidden, "`release_day_person_only`: only a board user sets `releasedOn`"),
    404: forkCompanyNotFound,
    422: because(
      r.unprocessable,
      "a status of the other kind, or a product, room or item it depends on that is not of this company; " +
        "`release_no_store_review`: `in_review` on a release that never passes a store; `release_day_needs_released`, " +
        "`release_day_invalid`, `release_day_in_future`: a `releasedOn` without status released, an unknown day or a future day",
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/roadmap-items/{id}",
  tags: ["roadmap"],
  summary: "Get a release or campaign",
  description:
    "Board users of the company, and agents with company-wide read access (as for its release notes). The item " +
    "with its tasks (status, priority, assignee and the task's " +
    "one-line summary in the item), its checklist (owners as role keys; stored Turkish owner names are mapped), the " +
    "item it depends on and its dependents, the open decisions on its tasks and, for campaigns, its numbers. " +
    "Tasks the caller may not read (private tasks) are left out with their decisions and counted in " +
    "hiddenIssueCount; hidden tasks are left out for everyone.",
  responses: { 200: sharedBody("RoadmapItemDetail"), 401: r.unauthorized, 403: taskListForbidden, 404: roadmapItemNotFound },
});

registerForkRoute({
  method: "patch",
  path: "/api/roadmap-items/{id}",
  tags: ["roadmap"],
  summary: "Change a release or campaign",
  description:
    "Board users and agents of the company: status, dates, label, summary, notes, checklist, product, room, " +
    "dependency, order or `archived`. `metadata` is merged into the stored one, so `platform` is kept. Changing a " +
    "release's version label renames its issue label and relabels its tasks. Tick one checklist step with " +
    "`PATCH /api/roadmap-items/{id}/checklist/{stepKey}`, which cannot overwrite a step someone else ticked. " +
    "Since 2026-11-30: a web, backend, server or panel release never takes `in_review`; `metadata.rollout` " +
    "`{ done, total, checkedAt?, source? }` (done ≤ total, null clears it) is how far the release has rolled out, kept " +
    "by the agent that rolls it out; `releasedOn` (YYYY-MM-DD, board users only) sets the day a released release went " +
    "out, for history filled in by hand. Activity: `roadmap_item.updated` with `previousStatus`.",
  body: updateRoadmapItemSchema,
  responses: {
    200: sharedBody("RoadmapItem"),
    400: r.badRequest,
    401: r.unauthorized,
    403: because(r.forbidden, "`release_day_person_only`: only a board user sets `releasedOn`"),
    404: roadmapItemNotFound,
    422: because(
      r.unprocessable,
      "a status of the other kind, an item that depends on itself, or a product, room or item of another company; " +
        "`release_no_store_review`, `release_day_needs_released`, `release_day_invalid`, `release_day_in_future`",
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/issues/{id}/roadmap-items",
  tags: ["roadmap"],
  summary: "Get the release and campaign of a task",
  description:
    "Board users and agents of the company who may read the task; the task is named by its id or its key " +
    "(`ABC-12`). A task is in at most one release and one campaign; each entry carries the task's one-line " +
    "`summary` in that item.",
  responses: {
    200: r.ok(z.array(roadmapLinkSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: forkNotFound("an unknown task, a task of another company, or a task the caller may not read."),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/issues/{id}/roadmap-item",
  tags: ["roadmap"],
  summary: "Put a task into a release or campaign, move it, or take it out",
  description:
    "Board users and agents who may change the task, the same decisions as `PATCH /api/issues/{id}`: a task the " +
    "caller may not read answers 404 like a missing one (a private task, a task outside a low-trust agent's " +
    "boundary, a task a scoped key was not given), and one they may read but not change 403 `issue_write_denied` " +
    "(such as a low-trust agent that reads it only through a mention); a viewer is refused as read-only (403). " +
    "`roadmapItemId: null` takes the task out of its item of that `kind`; `summary` says in one or two sentences " +
    "what the task does in the item. For a release, the task's release label is added, swapped or removed, and a " +
    "move writes `issue.release_changed` (\"5.0.8 → 5.0.9\"). A blocked task never joins the release of a task it " +
    "waits for, and no task joins a release whose blocked tasks wait for it. The answer is the task's items, as " +
    "`GET /api/issues/{id}/roadmap-items`. Activity: `issue.roadmap_item_set`.",
  body: setIssueRoadmapItemSchema,
  responses: {
    200: r.ok(z.array(roadmapLinkSchema)),
    400: r.badRequest,
    401: r.unauthorized,
    403: forkTaskWriteForbidden,
    404: forkNotFound("an unknown task, a task of another company or one the caller may not read; an unknown item answers 404 without a code."),
    422: releaseWaitRefusal,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/issue-release-tags",
  tags: ["roadmap"],
  summary: "Get the release tag and wait of tasks",
  description:
    "Board users of the company, and agents with company-wide read access; " +
    `at most ${ISSUE_RELEASE_TAGS_MAX_IDS} task ids in \`issueIds\` ` +
    "(comma-separated; none gives an empty list). For each task the caller may read: its release (id, version " +
    "label, version, status and the release it moved from) and, for a blocked task, what it waits for (the stated " +
    "wait, the unfinished blockers the caller may read, a count of the others, and whether a question waits for a " +
    "person).",
  query: z.object({ issueIds: z.string().optional() }),
  responses: {
    200: sharedBody("IssueReleaseTagsResponse"),
    400: because(r.badRequest, `more than ${ISSUE_RELEASE_TAGS_MAX_IDS} ids, or an id that is not a UUID`),
    401: r.unauthorized,
    403: taskListForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "put",
  path: "/api/issues/{id}/wait-reason",
  tags: ["roadmap"],
  summary: "Say what a blocked task waits for",
  description:
    "Board users and agents who may change the task. A `blocked` task waits for something real: another task " +
    "(`task`, with the blocker in `blockedByIssueIds`), a person, a device, a date (`untilAt`) or something else, in " +
    "one plain sentence. Waiting for the task's own release to ship is never a wait: that work is done. Setting " +
    "`blocked` together with its wait is `PATCH /api/issues/{id}` with `waitReason`. Activity: " +
    "`issue.wait_reason_set`.",
  body: issueWaitReasonInputSchema,
  responses: {
    200: r.ok(
      z.object({
        issueId: z.string(),
        kind: z.string(),
        note: z.string(),
        untilAt: z.string().nullable(),
        waitingOnUserId: z.string().nullable(),
        updatedAt: z.string().nullable(),
      }),
    ),
    400: r.badRequest,
    401: r.unauthorized,
    403: forkTaskWriteForbidden,
    404: forkNotFound("an unknown task, a task of another company or one the caller may not read."),
    422: releaseWaitRefusal,
  },
});

registerForkRoute({
  method: "delete",
  path: "/api/issues/{id}/wait-reason",
  tags: ["roadmap"],
  summary: "Remove what a blocked task waits for",
  description:
    "Board users and agents who may change the task. Refused while the wait is the only thing that explains why the " +
    "task is blocked (422 `wait_reason_still_needed`). Leaving `blocked` removes the wait by itself. Activity: " +
    "`issue.wait_reason_cleared`.",
  responses: {
    200: r.ok(z.object({ issueId: z.string(), removed: z.boolean() })),
    401: r.unauthorized,
    403: forkTaskWriteForbidden,
    404: forkNotFound("an unknown task, a task of another company or one the caller may not read."),
    422: paramsCodedError(
      "Unprocessable. `wait_reason_still_needed`: the task is blocked and the wait is the only thing that says what it waits for.",
      "wait_reason_still_needed",
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/release-labels/sync",
  tags: ["roadmap"],
  summary: "Make every release label carry exactly its release's tasks",
  description:
    "Board users only; agents get 403, because the answer names tasks across the company. Creates a missing release " +
    "label, renames it after its release, adds it to the release's tasks and takes it from tasks that are not in " +
    "the release. Archived releases are left as they are. Every change is an ordinary task update in the activity log.",
  responses: {
    200: sharedBody("ReleaseLabelSyncResult"),
    401: r.unauthorized,
    403: r.forbidden,
    404: forkCompanyNotFound,
  },
});

// Release notes, one checklist step, version history

const releaseNoteNotFound = forkNotFound("a malformed or unknown id, or a release or campaign of another company.");
const releaseNoteForbidden = paramsCodedError(
  "Forbidden. `release_note_access_denied`: outside the caller's company-wide read access (low-trust agents), or a " +
    "task-bridge or skill-test key on a write.",
  "release_note_access_denied",
);
const releaseNoteChanged = paramsCodedError(
  "Conflict. `release_note_changed`: the note changed after `expectedUpdatedAt`; read it again.",
  "release_note_changed",
);
const storeNoteRefusal = paramsCodedError(
  "Unprocessable. `release_note_not_release`: a campaign has no release notes. `release_note_locale_invalid`: not " +
    "a store language code (`tr`, `en-US`, `ar-SA`). `release_note_empty`: an empty store text. " +
    `\`release_note_too_long\`: over ${RELEASE_NOTE_STORE_BODY_MAX} characters (Google Play: ` +
    `${RELEASE_NOTE_GOOGLE_PLAY_BODY_MAX}). \`release_note_no_store\`: a web, backend, server or panel release ` +
    "never passes a store, so it has no store text (2026-11-30).",
  "release_note_not_release",
  "release_note_locale_invalid",
  "release_note_empty",
  "release_note_too_long",
  "release_note_no_store",
);

registerForkRoute({
  method: "get",
  path: "/api/roadmap-items/{id}/release-notes",
  tags: ["roadmap"],
  summary: "Get the release notes of a release",
  description:
    "Board users and agents of the company with company-wide read access. The internal note (what changed, for " +
    "whom, task links, known risks) and one store \"What's New\" text per store language, with their status " +
    "(`draft` or `approved`), `storeApproval` counts, `storeBodyMax` (Google Play: 500), whether the viewer may " +
    "approve (`canApprove`) and who approves (`approvers`: the deciders of the release's room; company owners " +
    "always may).",
  responses: {
    200: sharedBody("RoadmapReleaseNotesResponse"),
    401: r.unauthorized,
    403: releaseNoteForbidden,
    404: releaseNoteNotFound,
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/roadmap-items/{id}/release-notes/internal/generate",
  tags: ["roadmap"],
  summary: "Draft the internal release note from the release's tasks",
  description:
    "Board users and agents of the company. Builds the internal note from the one-line summaries of the release's " +
    "tasks. A note someone already wrote is replaced only with `overwrite: true` (409 " +
    "`release_note_overwrite_required`), and `expectedUpdatedAt` limits that to the version the writer saw. The body " +
    "may be left out. 201 when the note is new. Activity: `roadmap_item.release_note_generated`.",
  body: preprocessedBody(generateInternalReleaseNoteSchema),
  responses: {
    200: sharedBody("ReleaseNoteMutationResponse"),
    201: sharedBody("ReleaseNoteMutationResponse", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: releaseNoteForbidden,
    404: releaseNoteNotFound,
    409: paramsCodedError(
      "Conflict. `release_note_overwrite_required`: a written note would be replaced; send `overwrite: true`. " +
        "`release_note_changed`: the note changed after `expectedUpdatedAt`.",
      "release_note_overwrite_required",
      "release_note_changed",
    ),
    422: paramsCodedError("Unprocessable. `release_note_not_release`: a campaign has no release notes.", "release_note_not_release"),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/roadmap-items/{id}/release-notes/internal",
  tags: ["roadmap"],
  summary: "Write the internal release note",
  description:
    "Board users and agents of the company. `expectedUpdatedAt` is the note's `updatedAt` the writer saw (null: " +
    "there was no note), so nobody overwrites text they never saw. 201 when the note is new. Activity: " +
    "`roadmap_item.release_note_updated` when the text changed.",
  body: updateInternalReleaseNoteSchema,
  responses: {
    200: sharedBody("ReleaseNoteMutationResponse"),
    201: sharedBody("ReleaseNoteMutationResponse", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: releaseNoteForbidden,
    404: releaseNoteNotFound,
    409: releaseNoteChanged,
    422: paramsCodedError(
      "Unprocessable. `release_note_not_release`: a campaign has no release notes. `release_note_too_long`: the note is too long.",
      "release_note_not_release",
      "release_note_too_long",
    ),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/roadmap-items/{id}/release-notes/store/{locale}",
  tags: ["roadmap"],
  summary: "Write the store \"What's New\" text of one language",
  description:
    "Board users and agents of the company. Creates or changes the text of one store language; `locale` is " +
    `normalized (\`en_us\` → \`en-US\`). At most ${RELEASE_NOTE_STORE_BODY_MAX} characters, ` +
    `${RELEASE_NOTE_GOOGLE_PLAY_BODY_MAX} for an Android release. Changing an approved text sets it back to ` +
    "`draft`. 201 when the language is new. Activity: `roadmap_item.release_note_created` or " +
    "`roadmap_item.release_note_updated` (with `approvalCleared`).",
  body: upsertStoreReleaseNoteSchema,
  responses: {
    200: sharedBody("ReleaseNoteMutationResponse"),
    201: sharedBody("ReleaseNoteMutationResponse", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: releaseNoteForbidden,
    404: releaseNoteNotFound,
    409: releaseNoteChanged,
    422: storeNoteRefusal,
  },
});

registerForkRoute({
  method: "delete",
  path: "/api/roadmap-items/{id}/release-notes/store/{locale}",
  tags: ["roadmap"],
  summary: "Remove the store text of one language",
  description:
    "Board users only: a person removes a store text; agents only write drafts (403 " +
    "`release_note_remove_requires_person`). Activity: `roadmap_item.release_note_deleted`.",
  responses: {
    200: sharedBody("ReleaseNoteMutationResponse"),
    401: r.unauthorized,
    403: paramsCodedError(
      "Forbidden. `release_note_remove_requires_person`: agents cannot remove a store text. " +
        "`release_note_access_denied`: outside the caller's access.",
      "release_note_remove_requires_person",
      "release_note_access_denied",
    ),
    404: paramsCodedError(
      "Not found. `not_found`: a malformed or unknown id, or an item of another company. `release_note_not_found`: " +
        "the release has no text in this language.",
      "not_found",
      "release_note_not_found",
    ),
    422: storeNoteRefusal,
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/roadmap-items/{id}/release-notes/store/{locale}/approve",
  tags: ["roadmap"],
  summary: "Approve the store text of one language",
  description:
    "Only a person: a decider of the release's room who is an active member of the company, or an active company " +
    "owner. Agents get 403 `release_note_approve_requires_person`; other people 403 " +
    "`release_note_approve_forbidden` (`details.params.room`). `expectedUpdatedAt` approves only the text the person " +
    "saw. Approving an approved text again leaves it as it is. The body may be left out. Activity: " +
    "`roadmap_item.release_note_approved`.",
  body: preprocessedBody(approveReleaseNoteSchema),
  responses: {
    200: sharedBody("ReleaseNoteMutationResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: paramsCodedError(
      "Forbidden. `release_note_approve_requires_person`: an agent. `release_note_approve_forbidden`: neither a " +
        "decider of the release's room nor a company owner. `release_note_access_denied`: outside the caller's access.",
      "release_note_approve_requires_person",
      "release_note_approve_forbidden",
      "release_note_access_denied",
    ),
    404: paramsCodedError(
      "Not found. `not_found`: a malformed or unknown id, or an item of another company. `release_note_not_found`: " +
        "the release has no text in this language.",
      "not_found",
      "release_note_not_found",
    ),
    409: releaseNoteChanged,
    422: storeNoteRefusal,
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/roadmap-items/{id}/checklist/{stepKey}",
  tags: ["roadmap"],
  summary: "Tick or untick one checklist step",
  description:
    "Board users and agents of the company. Changes one step under a row lock, so a person and an agent ticking " +
    "different steps at once do not overwrite each other. A step ticked now records when; `note` (optional) is kept " +
    "with the step. Old Turkish owner names become role keys. The answer is the item. Activity: " +
    "`roadmap_item.checklist_step_set` when something changed.",
  body: setRoadmapChecklistStepSchema,
  responses: {
    200: sharedBody("RoadmapItem"),
    400: r.badRequest,
    401: r.unauthorized,
    403: releaseNoteForbidden,
    404: paramsCodedError(
      "Not found. `not_found`: a malformed or unknown id, or an item of another company. `checklist_step_not_found`: " +
        "the checklist has no step with this key.",
      "not_found",
      "checklist_step_not_found",
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/projects/{id}/version-history",
  tags: ["roadmap"],
  summary: "Get a product's version history",
  description:
    "Board users and agents of the company who may read the product (404 otherwise, like `GET /api/projects/{id}`) " +
    "and have company-wide read access. The product's released versions, newest first (at most 50), each with its " +
    "release date, task count, internal note and store texts, and the next open releases (at most 5); the totals " +
    "count all of them.",
  responses: {
    200: sharedBody("ProductVersionHistoryResponse"),
    401: r.unauthorized,
    403: releaseNoteForbidden,
    404: forkNotFound("a malformed or unknown id, a product of another company, or one the caller may not read."),
  },
});

// Creative pieces, design proposals, product design screens and performance numbers

const creativeNotFound = forkNotFound(
  "a malformed or unknown id, a piece of another company, or a piece whose task the caller may not read.",
);
const creativeWriteForbidden = codedError(
  "Forbidden. `issue_write_denied`: the caller may not change (or comment on) the piece's task, as on the task " +
    "routes. `creative_stage_deciders_only`: from `final` on (approved, live, measuring, closed) a piece moves only " +
    "by its deciders, a company owner or admin, or the agent doing its task. `creative_stage_needs_approval`: the " +
    "agent doing the task moves a piece into `final`, `live` or `measuring` from any other stage only after a person " +
    "approved its newest version. `design_fix_open` (design fix): no agent moves an open design fix (`brief.intent` " +
    "`fix`, brief to revision) that has a revision into a closed stage; a person cancels it.",
  ["issue_write_denied"],
  ["creative_stage_deciders_only", z.object({ code: z.literal("creative_stage_deciders_only"), stage: z.string() })],
  ["creative_stage_needs_approval", z.object({ code: z.literal("creative_stage_needs_approval"), stage: z.string() })],
  ["design_fix_open", z.object({ code: z.literal("design_fix_open"), params: z.object({ creativeItemId: z.string() }) })],
);
const creativeVersionRefusal = codedError(
  "Unprocessable. `decision_already_answered`: the decision card is not open any more. `decision_not_for_people`: " +
    "the card asks an agent. A card or attachment that is not on the piece's task answers 422 without a code.",
  ["decision_already_answered"],
  ["decision_not_for_people"],
);
// Fork (design revisions): the refusals of a version posted with its card in one call.
const creativeVersionPostRefusal = codedError(
  "Unprocessable. `decision_already_answered` / `decision_not_for_people`: as for `decisionInteractionId`. " +
    "`decision_card_invalid`: the card breaks the card rules, needs `attachmentId`, or comes with " +
    "`decisionInteractionId` (`details.problems` lists every fix). `decision_routing_off`: a card in a company " +
    "without rooms. `design_version_needs_decision`: a design picture in a company with rooms needs `decisionCard` " +
    "(`details.hint`). A card or attachment that is not on the piece's task answers 422 without a code.",
  ["decision_already_answered"],
  ["decision_not_for_people"],
  ["decision_card_invalid", z.object({ code: z.literal("decision_card_invalid"), problems: z.array(z.string()) })],
  ["decision_routing_off"],
  ["design_version_needs_decision", z.object({ code: z.literal("design_version_needs_decision"), hint: z.string() })],
);

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/creative-items",
  tags: ["creative"],
  summary: "List creative pieces and design proposals",
  description:
    "Board users of the company, and agents with company-wide read access. Every piece is a task: pieces whose task " +
    "the caller may not read are " +
    "left out. Filters: `kind` (`creative` or `design`), `stage`, `sourceItemId` (the release or campaign it was " +
    "made for) and `projectId`. `closedWithinDays` (1–3650) leaves out closed pieces (stopped, finished, cancelled) " +
    "last changed longer ago and counts them in `hiddenClosedCount`.",
  query: z.object({
    kind: z.enum(CREATIVE_ITEM_KINDS).optional(),
    stage: z.enum(CREATIVE_STAGES).optional(),
    sourceItemId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
    closedWithinDays: z.number().int().min(1).max(3650).optional(),
  }),
  responses: {
    200: sharedBody("CreativeItemsResponse"),
    400: codedError(
      "Bad request. `invalid_id`: a malformed id filter. `invalid_query`: `closedWithinDays` is not a whole number " +
        "from 1 to 3650.",
      ["invalid_id"],
      ["invalid_query"],
    ),
    401: r.unauthorized,
    403: taskListForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/creative-items",
  tags: ["creative"],
  summary: "Make a task a creative piece or a design proposal",
  description:
    "Board users and agents who may change the task (`issueId`: a task of this company the caller may read). One " +
    "piece per task. With `sourceItemId` (an open release or campaign of the company) the task is also put into " +
    "that item, with the brief's goal as its summary, in the same transaction. Starting at `final` or later needs " +
    "the piece's deciders. Activity: `creative_item.created`, and `issue.roadmap_item_set` with a source.",
  body: createCreativeItemSchema,
  responses: {
    201: sharedBody("CreativeItem", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: creativeWriteForbidden,
    404: forkCompanyNotFound,
    409: because(r.conflict, "the task is already a creative piece or a design proposal"),
    422: codedError(
      "Unprocessable. `source_archived` / `source_closed`: the release or campaign is archived or already over. A " +
        "task, product, room or release/campaign that is not of this company answers 422 without a code.",
      ["source_archived"],
      ["source_closed", z.object({ code: z.literal("source_closed"), status: z.string() })],
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/creative-items/{id}",
  tags: ["creative"],
  summary: "Get a creative piece or design proposal",
  description:
    "Board users and agents who may read the piece's task. Its context (brief, task, product, the release or " +
    "campaign it is for), versions (each with its decision card: question, card, button labels, kind, urgency, " +
    "answer-by time, deciders, whether the viewer decides it, and how it ended: `rejected` or " +
    "`changes_requested`, who decided and their note), comments (video second or picture point), the number of " +
    "agent-to-agent messages, numbers against targets, deciders, the product screens a design proposal changes " +
    "(`designScreens`) and the piece's history (`activity`).",
  responses: { 200: sharedBody("CreativeItemDetail"), 401: r.unauthorized, 403: r.forbidden, 404: creativeNotFound },
});

registerForkRoute({
  method: "patch",
  path: "/api/creative-items/{id}",
  tags: ["creative"],
  summary: "Change a creative piece or design proposal",
  description:
    "Board users and agents who may change the piece's task. Moving to `final` or later needs its deciders. A new " +
    "`sourceItemId` moves the task out of the old release or campaign and into the new one, in the same " +
    "transaction. Moving the piece to `stopped`, `finished` or `cancelled` withdraws its version cards that still " +
    "wait, so a closed design is never approved. `brief.intent` and `brief.replacedBaseline` are server-owned " +
    "(design fix): a new `brief` keeps the piece's values. Activity: `creative_item.updated`, " +
    "`issue.roadmap_item_set` when the source moved, and `issue.thread_interaction_withdrawn` for each withdrawn card.",
  body: updateCreativeItemSchema,
  responses: {
    200: sharedBody("CreativeItem"),
    400: r.badRequest,
    401: r.unauthorized,
    403: creativeWriteForbidden,
    404: creativeNotFound,
    422: codedError(
      "Unprocessable. `source_archived` / `source_closed`: the new release or campaign is archived or already over. " +
        "A product, room or release/campaign that is not of this company answers 422 without a code.",
      ["source_archived"],
      ["source_closed", z.object({ code: z.literal("source_closed"), status: z.string() })],
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/creative-items/{id}/versions",
  tags: ["creative"],
  summary: "Add a version of a creative piece",
  description:
    "Board users and agents who may change the piece's task. `attachmentId` is an attachment of the task; " +
    "`decisionInteractionId` is the open question on the same task, asked of people, that decides this version (one " +
    "card per version). A version's `stage` becomes the piece's stage, under the same deciders rule. The answer is " +
    "the stored version. Fork (design revisions): with `decisionCard` (and `attachmentId`) the version's routed " +
    "`request_confirmation` card is made in the same call, with the picture first in its media, routed by " +
    "`decisionCategory` (else the product's decision type for a design, else `creative`) and the optional " +
    "`decisionUrgency` (`decisionDepartmentKey` is accepted and ignored), exactly as `POST /api/issues/{id}/interactions` routes a board " +
    "question; agents need their run id (401). If the card cannot be made the version is removed again. The piece's " +
    "older version cards that still wait are withdrawn. A design piece in a company with rooms that sends a picture " +
    "needs a card. Fork (creative sets): `media` (2–40) makes the version a set of pictures in that order, each an " +
    "image attachment of the task with its `label`, `locale`, `device` and `caption`; the first is the version's " +
    "picture (`attachmentId` may be left out; when sent it must be the first, 422 `creative_set_cover_mismatch`), a " +
    "card without `media` shows the set's first six. A picture the deciders marked `ok` in the previous version that " +
    "comes back with the same attachment keeps its `ok`. Activity: `creative_item.version_added`, plus " +
    "`issue.thread_interaction_created` and `decision.routed` for a card.",
  body: createCreativeVersionSchema,
  responses: {
    201: sharedBody("creative version row", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: creativeWriteForbidden,
    404: creativeNotFound,
    409: paramsCodedError(
      "Conflict. `decision_in_use`: the card already decides another version. `design_already_approved`: the design " +
        "is approved (final, live or measuring). `creative_item_closed`: the piece is stopped, finished or cancelled.",
      "decision_in_use",
      "design_already_approved",
      "creative_item_closed",
    ),
    422: creativeVersionPostRefusal,
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/creative-versions/{id}",
  tags: ["creative"],
  summary: "Change a version's note or decision card",
  description:
    "Board users and agents who may change the piece's task. A new decision card must be open, asked of people and " +
    "unused. Activity: `creative_item.version_updated`.",
  body: updateCreativeVersionSchema,
  responses: {
    200: sharedBody("creative version row"),
    400: r.badRequest,
    401: r.unauthorized,
    403: creativeWriteForbidden,
    404: forkNotFound("a malformed or unknown id, a version of another company, or one whose task the caller may not read."),
    409: codedError("Conflict. `decision_in_use`: the card already decides another version.", ["decision_in_use"]),
    422: creativeVersionRefusal,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/creative-items/{id}/comments",
  tags: ["creative"],
  summary: "Comment on a creative piece",
  description:
    "Anyone who may comment on the piece's task. `mediaTimeSec` pins the comment to a second of a video and " +
    "`pinX`/`pinY` (0–1) to a point of a picture. A person's comment is also copied to the task thread " +
    "(\"Tasarım sohbeti …\" for a design, \"Kreatif sohbeti …\" for a creative piece) and wakes the task's " +
    "assignee like `POST /api/issues/{id}/comments` (reason `issue_commented`, `requestedByActorType: user`, the " +
    "same payload and rule: no wake for a closed task or the agent's own comment); an agent's comment is stored " +
    "only. Fork (creative sets): `mediaId` puts the comment on one picture of a set (its version becomes " +
    "`versionId`); while that version's card waits, a person's comment on a picture stays on the piece (no copy, no " +
    "wake): the answer wakes the designer once. Activity: `creative_item.commented`, plus `issue.comment_added` for " +
    "the copy.",
  body: createCreativeCommentSchema,
  responses: {
    201: sharedBody("creative comment row", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: codedError("Forbidden. `issue_write_denied`: the caller may not comment on the piece's task.", ["issue_write_denied"]),
    404: creativeNotFound,
    422: because(
      r.unprocessable,
      "`versionId` is not a version of this piece, or `mediaId` (code `creative_media_invalid`) is not a picture of it",
    ),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/creative-version-media/{id}/verdict",
  tags: ["creative"],
  summary: "Mark one picture of a set ok or to fix",
  description:
    "Fork (creative sets, owner 2026-12-04). People only: the piece's deciders (its decision type's room), or a " +
    "company owner or admin. `verdict` `ok`, `fix` or null (cleared), on the newest version's pictures of an open " +
    "piece. A `note` is stored as a comment on the picture, with `pinX`/`pinY` when sent; while the version's card " +
    "waits it stays on the piece, else it is copied to the task and wakes its assignee like a piece comment. " +
    "Activity: `creative_item.media_verdict_set`.",
  body: setCreativeMediaVerdictSchema,
  responses: {
    200: sharedBody("the picture's verdict { id, verdict, verdictAt, commentId }"),
    400: r.badRequest,
    401: r.unauthorized,
    403: codedError(
      "Forbidden. `creative_media_people_only`: agents do not mark pictures. `creative_media_deciders_only`: the " +
        "caller does not decide this piece and is not a company owner or admin.",
      ["creative_media_people_only"],
      ["creative_media_deciders_only"],
    ),
    404: forkNotFound("an unknown picture, one of another company, or one whose task the caller may not read."),
    409: codedError(
      "Conflict. `creative_media_old_version`: the picture is not of the newest version. `creative_item_closed`: the " +
        "piece is stopped, finished or cancelled.",
      ["creative_media_old_version"],
      ["creative_item_closed"],
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/performance-metrics",
  tags: ["creative"],
  summary: "Record the numbers of a campaign or creative piece",
  description:
    "Board users and agents of the company. Up to 40 numbers for one subject (`roadmap_item` or `creative_item`), " +
    "each with an optional target, unit, period and source; `betterWhen` says whether higher or lower is better. " +
    "Activity: `performance.recorded`.",
  body: recordPerformanceMetricsSchema,
  responses: {
    201: sharedBody("PerformanceMetric[]", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: forkCompanyNotFound,
    422: because(r.unprocessable, "the campaign or creative piece is not of this company"),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/performance-metrics",
  tags: ["creative"],
  summary: "List the numbers of a campaign or creative piece",
  description: "Board users and agents of the company. Both query parameters are required (400 otherwise).",
  query: z.object({ subjectKind: z.enum(PERFORMANCE_SUBJECT_KINDS), subjectId: z.string().uuid() }),
  responses: {
    200: sharedBody("PerformanceMetric[]"),
    400: codedError("Bad request: `subjectKind` or `subjectId` is missing. `invalid_id`: a malformed `subjectId`.", ["invalid_id"]),
    401: r.unauthorized,
    403: r.forbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/projects/{id}/design-screens",
  tags: ["creative"],
  summary: "List a product's design screens",
  description:
    "Board users and agents who may read the product (404 otherwise), then only with company-wide read access " +
    "(403), as for the product's version history. The product (`project`), its screens by area and the product's " +
    "open design proposals whose task the caller may read. Fork (design revisions): each screen also says what it " +
    "shows, read from every proposal linked to it that the caller may read: `live` (the approved version of the " +
    "newest proposal that is live, measured or built, else the baseline picture), `latestRevision`, " +
    "`openProposal` and the display `status` (`retired`; `changing` while a proposal is open or approved but not " +
    "built; else `live`). `roles` names the product's designer, builder, coordinator (derived from the rooms), " +
    "decision type and design site; `deciders` who decides its revisions.",
  responses: {
    200: sharedBody("DesignScreensResponse"),
    401: r.unauthorized,
    403: taskListForbidden,
    404: forkNotFound("a malformed or unknown id, a product of another company, or one the caller may not read."),
  },
});

const designScreenWriteForbidden = paramsCodedError(
  "Forbidden. `design_screen_write_denied`: only board users of the company and the agent that is the product's " +
    "designer write its screens (`details.params.projectId`).",
  "design_screen_write_denied",
);

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/design-screens",
  tags: ["creative"],
  summary: "Add a product design screen",
  description:
    "Board users of the company, and the agent that is the product's designer (every other agent gets 403 " +
    "`design_screen_write_denied`). A screen is unique by product, area and name; its baseline picture " +
    "(`currentAttachmentId`) is an attachment of the company, and `lastProposalItemId` a design proposal of the " +
    "same product. Activity: `design_screen.created`.",
  body: createDesignScreenSchema,
  responses: {
    201: sharedBody("DesignScreen", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: designScreenWriteForbidden,
    404: forkCompanyNotFound,
    422: codedError(
      "Unprocessable: a product, attachment or design proposal that is not of this company, or a screen with this " +
        "area and name already in the product (no code). `invalid_design_proposal`: `lastProposalItemId` is a " +
        "proposal of another product.",
      ["invalid_design_proposal"],
    ),
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/design-screens/{id}",
  tags: ["creative"],
  summary: "Change a product design screen",
  description:
    "Board users of the company, and the agent that is the product's designer: its picture, version label, status, " +
    "last proposal (one of the same product), notes, order or `archived`. Activity: `design_screen.updated`.",
  body: updateDesignScreenSchema,
  responses: {
    200: sharedBody("DesignScreen"),
    400: r.badRequest,
    401: r.unauthorized,
    403: designScreenWriteForbidden,
    404: forkNotFound("a malformed or unknown id, or a screen of another company."),
    422: codedError(
      "Unprocessable: an attachment or design proposal that is not of this company, or a screen with this area and " +
        "name already in the product (no code). `invalid_design_proposal`: `lastProposalItemId` is a proposal of " +
        "another product.",
      ["invalid_design_proposal"],
    ),
  },
});

// Fork (design revisions): product roles, a screen's revisions and chat, the piece of a task, the build task
// (plan §7.12, §7.14; doc/departments.md "Design revisions").

registerForkRoute({
  method: "put",
  path: "/api/projects/{id}/design-roles",
  tags: ["creative"],
  summary: "Set who designs and builds a product",
  description:
    "Company owners and admins only (403 otherwise); the product must be one the caller may read (404). A full " +
    "replace: `designerAgentId` (the agent a screen comment wakes), `builderAgentId` (the agent an approved design " +
    "goes to), `decisionCategory` (`design`: the creative room decides revisions; `technical`, for internal panels) " +
    "and `designSiteUrl` (an http or https address; another scheme answers 400 with `params.code` " +
    "`design_site_url_invalid`). The coordinator is not stored: it is the lead of the first active room that lists the " +
    "product. The answer is the product's `ProjectDesignRoles`. Activity: `project.design_roles_set` with the new " +
    "and the previous values.",
  body: setProjectDesignRolesSchema,
  responses: {
    200: sharedBody("ProjectDesignRoles"),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: forkNotFound("a malformed or unknown id, a product of another company, or one the caller may not read."),
    422: paramsCodedError(
      "Unprocessable. `design_role_agent_invalid`: the designer or builder is not an agent of the company that works " +
        "(`details.params.field`).",
      "design_role_agent_invalid",
    ),
  },
});

const designScreenNotFound = forkNotFound(
  "a malformed or unknown id, a screen of another company, an archived screen, or one of a product the caller may " +
    "not read.",
);

registerForkRoute({
  method: "get",
  path: "/api/design-screens/{id}",
  tags: ["creative"],
  summary: "Get a design screen with every revision and its chat",
  description:
    "The checks of the product's screen list (404, then 403 for a caller outside company-wide read access). " +
    "`revisions`, newest first: every version of every proposal of the screen whose task the caller may read " +
    "(`proposal` with its `ordinal` and `intent`, `label` \"Öneri n · vN\", picture, note, author, verdict, `isLive`, " +
    "`isCurrent`, the decider's `decisionNote` and `decidedByName`), then each picture an approved fix replaced " +
    "(kind `replaced`, key `replaced:<proposal id>`), then the screen's stored picture as kind `baseline` only when " +
    "it is no listed version's picture (else that version is `isCurrent`). `comments`: the chat of those proposals, oldest first, each with its " +
    "`proposalId`. `activity`: the decisions and build tasks of those proposals, newest first, each with its " +
    "`proposalId` (they stay after a proposal is approved or closed). `proposals` with their build task, " +
    "`openProposal` (the open one in full, for its decision panel), `roles`, `deciders` and `hiddenProposalCount` " +
    "(proposals the caller may not read).",
  responses: {
    200: sharedBody("DesignScreenDetail"),
    401: r.unauthorized,
    403: taskListForbidden,
    404: designScreenNotFound,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/design-screens/{id}/comments",
  tags: ["creative"],
  summary: "Write in a design screen's chat",
  description:
    "Board users and agents (the PM from a chat); low-trust agents and scoped keys get 403. Serialized per screen: " +
    "the message goes to the screen's open proposal (brief to revision) or opens one: a task \"<product> · <screen>: " +
    "düzeltme\" (`intent` `fix`, the default: bring the screen back to its intended design) or \"<product> · " +
    "<screen>: tasarım değişikliği\" (`intent` `change`), stored as the piece's `brief.intent` and ignored when the " +
    "message joins an open proposal, assigned to the product's designer (the caller needs `tasks:assign` for it; the caller " +
    "is its creator with its run, so a chat turn links it back) and a design piece in stage `revision` linked to " +
    "the screen (and to `sourceItemId`, an open release or campaign, checked only when a proposal opens). An open " +
    "proposal whose task is done or cancelled is over: it is cancelled, its waiting cards are withdrawn and a new " +
    "one opens. An open proposal the caller may not read answers 403 `issue_write_denied` before anything is " +
    "stored. The message is stored on the proposal and " +
    "copied to its task (\"Tasarım sohbeti …\"), which wakes the designer (`requestedByActorType` of the author: " +
    "`user` for a person); the designer's own message is stored only, and a proposal it opened gets the assignment " +
    "wake. `versionId` is stored when it is a version of that proposal, else named in the copy. Activity: " +
    "`design_screen.commented` and, when a proposal opened, `design_screen.proposal_opened`, `issue.created`, " +
    "`creative_item.created`; plus `issue.comment_added` and `creative_item.commented`.",
  body: createDesignScreenCommentSchema,
  responses: {
    201: sharedBody("DesignScreenCommentResult", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: codedError(
      "Forbidden: the caller may not assign the designer a task or comment on the open proposal's task (upstream " +
        "authorization details), or `task_list_access_denied` / `scoped_key_denied` (company-wide read boundary).",
      ["task_list_access_denied"],
      ["scoped_key_denied"],
      ["issue_write_denied"],
    ),
    404: designScreenNotFound,
    409: paramsCodedError(
      "Conflict. `design_screen_retired`: the screen is retired. `design_proposal_open`: another request opened the " +
        "screen's proposal at the same moment; send the message again.",
      "design_screen_retired",
      "design_proposal_open",
    ),
    422: paramsCodedError(
      "Unprocessable. `design_roles_missing`: the product has no designer (`details.params.projectId`). " +
        "`invalid_design_version`: `versionId` is not a revision of this screen. `source_archived` / " +
        "`source_closed`: the release or campaign is archived or over.",
      "design_roles_missing",
      "invalid_design_version",
      "source_archived",
      "source_closed",
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/issues/{id}/creative-item",
  tags: ["creative"],
  summary: "Get the piece behind a task",
  description:
    "Board users and agents who may read the task (its id or key). The creative piece or design proposal the task " +
    "is: its summary with `designScreenId`, `screen` {id, projectId, area, name} and `buildIssue`, so a woken " +
    "designer finds its work. 404 when the task is not a piece.",
  responses: {
    200: sharedBody("IssueCreativeItem"),
    401: r.unauthorized,
    403: r.forbidden,
    404: forkNotFound("an unknown task, one the caller may not read, or a task that is not a piece."),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/creative-items/{id}/build-task",
  tags: ["creative"],
  summary: "Open the build task of an approved design",
  description:
    "Company owners and admins, and the deciders of the design's decision type. An approval opens the build task " +
    "by itself; this opens it once when that could not happen (no builder then). The task goes to the product's " +
    "builder (todo), with a review stage for the designer and an approval stage for the coordinator, in the " +
    "proposal's release or campaign. Activity: `issue.created`, `design.build_task_created`.",
  responses: {
    201: sharedBody("DesignBuildTaskResult", "Created"),
    401: r.unauthorized,
    403: codedError(
      "Forbidden. `design_build_forbidden`: neither a company owner or admin nor a decider of the design.",
      ["design_build_forbidden"],
    ),
    404: creativeNotFound,
    409: paramsCodedError(
      "Conflict. `design_build_not_ready`: the piece is not a design in `final` or `live`, or its build task exists.",
      "design_build_not_ready",
    ),
    422: paramsCodedError(
      "Unprocessable. `design_roles_missing`: the product has no builder (`details.params.role`).",
      "design_roles_missing",
    ),
  },
});

// Agent work

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/agent-work",
  tags: ["agent-work"],
  summary: "See what every agent is doing and where work waits",
  description:
    "Read-only. Board users of the company, and agents with company-wide read access (as for the company run list). " +
    "For each agent: its room, the active run, the runs of the last 12 hours, queued tasks and what it waits for " +
    "(a person, a decision, an account limit); for the company: the flow from queued through running, in review and " +
    "waiting for a decision to done today. Task titles follow the viewer's task read access; a run on a task the " +
    "viewer may not read shows only its timing. `dayStart` is the viewer's local midnight for \"done today\"; " +
    "without it (or when it is not within the last day) the last 24 hours count. `flowWaits` (fork, flow-waits) is " +
    "`GET /api/companies/{companyId}/flow-waits` for the viewer: unassigned and coordinator-held tasks of the rooms. " +
    // Fork (agent work UX §C–D): states, wake reasons, places in line, blocked waits, backlog counts and the plan.
    "Every agent comes, in the owner's room order with each room's lead first, with a one-line `state` " +
    "(`running`, `queued`, `waiting`, `idle`) and the `stateReason` it rests on (`running`, `limit`, `agent_status`, " +
    "`queued_runs`, `queued_tasks`, `decision`, `blocked`, `idle`). Each active run says why the agent woke " +
    "(`wake.code`, read from the run's stored wake reason: a finished blocker, an assignment, a comment, a chat " +
    "message, a mention, an answered decision, a retry or continuation, a limit reset, a timer and others; " +
    "`blockers_resolved` names the finished task when the viewer may read it, and never who finished it; on a task " +
    "the viewer may not read only the code is kept) and a queued run its `queuePosition` (1 starts next) in the " +
    "order queue dispatch starts runs: chat-lane runs first, then an in-progress task whose blockers are finished, " +
    "other ready tasks, runs without a task and tasks that still wait for an unfinished task; within each by the " +
    "task's priority, then the oldest run. `blocked` counts the agent's blocked tasks (also those the viewer may not " +
    "read, never named), lists the readable ones (the longest blocked first, at most " +
    `${AGENT_WORK_BLOCKED_LIST_LIMIT}) and says what each waits for (\`kind\`): its stated wait (\`task\`, ` +
    "`person`, `device`, `date`, `other`), else its unfinished blockers (`task`, or `release` when every readable " +
    "blocker is in one open release), else a pending `decision`, an account `limit` or an unblock owner (`person`), " +
    "else `unblocked` (every blocker finished; it waits for the agent's turn, with `resolvedBlockers`), else " +
    "`missing` (no reason written); with its blockers (holder, release), the counts of blockers the viewer may not " +
    "read and the place of its queued run. `notStarted.count` counts all of the agent's backlog tasks not started " +
    "yet, also those the viewer may not read (never named). `estimate` is one run's expected length (the agent's average " +
    "over the last 24 hours without runs under a minute or over 6 hours, else the company's, else 30 minutes; " +
    "always an estimate), and `plan` the agent's next work: every queued run in queue order, then up to " +
    `${AGENT_WORK_PLAN_LIMIT} of its open tasks without a run that the viewer may read, by priority; ` +
    "`planTotal` counts all of it.",
  query: z.object({ dayStart: z.string().datetime().optional() }),
  responses: { 200: sharedBody("AgentWorkResponse"), 401: r.unauthorized, 403: r.forbidden },
});

// Agent permissions: each agent's own key for an outside system

const agentPermissionsManage = because(
  r.forbidden,
  "board users of the company read; only company owners and admins (and instance admins) change permissions; agents get 403",
);
const agentNotFound = because(r.notFound, "an unknown agent, or an agent of another company");
const agentGrantNotFound = because(r.notFound, "an unknown permission, or a permission of another company");
const agentPermissionValuesRefusal = codedError(
  "Unprocessable. `agent_integration_unknown_variables`: a variable the system does not have (`details.expected`). " +
    "`agent_integration_missing_values`: a required value is missing or empty (`details.missing`). " +
    "`agent_integration_identifier_invalid`: a non-secret value is not a short single-line identifier. " +
    "`agent_integration_keyless`: the system takes no key. `agent_integration_expiry_invalid`: `expiresAt` is not " +
    "in the future.",
  ["agent_integration_unknown_variables"],
  ["agent_integration_missing_values"],
  ["agent_integration_identifier_invalid"],
  ["agent_integration_keyless"],
  ["agent_integration_expiry_invalid"],
);
const integrationDefinitionNotFound = because(r.notFound, "an unknown system, or a system of another company");
const integrationDefinitionVariableTaken = codedError(
  "Unprocessable. `agent_integration_definition_variable_taken`: a built-in system or another of the company's " +
    "systems already uses the variable name (`details.variable`).",
  ["agent_integration_definition_variable_taken"],
);

registerForkRoute({
  method: "get",
  path: "/api/integrations/catalog",
  tags: ["agent-integrations"],
  summary: "List the built-in outside systems",
  description:
    "Board users only. The built-in systems an agent can be given its own key for, with their variables, " +
    "key-creation steps (Turkish and English), recommended limits (`recommendedLimits`: `allowed` and " +
    "`needsDecision`, each in `tr` and `en`), renewal period, `source: builtin` and whether they can be checked " +
    "automatically. Never a value.",
  responses: { 200: sharedBody("AgentIntegrationCatalogEntry[]"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/integrations/catalog",
  tags: ["agent-integrations"],
  summary: "List the outside systems of a company",
  description:
    "Board users of the company. The built-in systems, then the company's own active systems (`source: company`, " +
    "`custom-<slug>` keys, `definitionId`).",
  responses: { 200: sharedBody("AgentIntegrationCatalogEntry[]"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "get",
  path: "/api/agents/{agentId}/integrations",
  tags: ["agent-integrations"],
  summary: "List an agent's permissions",
  description:
    "Board users of the agent's company. Every system of the company with this agent's status, its active " +
    "permission (limits, variables and whether each is in the agent's environment, expiry, last check) and the " +
    "system's variables already in the agent's environment without a permission. Status and check texts are stored " +
    "in Turkish; `statusCode`/`statusParams` and `grant.lastCheckCode`/`lastCheckParams` say the same in a stable " +
    "form. `canManage` is true for company owners and admins. Never a value.",
  responses: { 200: sharedBody("AgentIntegrationsResponse"), 401: r.unauthorized, 403: r.forbidden, 404: agentNotFound },
});

registerForkRoute({
  method: "get",
  path: "/api/agents/{agentId}/integrations/brief",
  tags: ["agent-integrations"],
  summary: "Get the run brief the agent's runs receive",
  description:
    "Board users of the agent's company. Exactly the text every run of the agent gets: `text` is the run brief, the " +
    "permission summary (systems, limits and variable names, never a value) followed by the active standing rules " +
    "of the agent's rooms; null when there is neither, and then its runs get no brief. `systems` counts the systems " +
    "in the permission summary.",
  responses: { 200: sharedBody("AgentIntegrationBriefResponse"), 401: r.unauthorized, 403: r.forbidden, 404: agentNotFound },
});

registerForkRoute({
  method: "get",
  path: "/api/agents/{agentId}/integrations/events",
  tags: ["agent-integrations"],
  summary: "List an agent's permission changes",
  description:
    "Board users of the agent's company. The agent's `agent.integration.*` activity entries (`granted`, `tested`, " +
    "`rotated`, `revoked`), newest first; `limit` is 20 by default and at most 100.",
  query: z.object({ limit: z.number().int().min(1).max(100).optional() }),
  responses: { 200: sharedBody("ActivityEvent[]"), 401: r.unauthorized, 403: r.forbidden, 404: agentNotFound },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/agent-integrations",
  tags: ["agent-integrations"],
  summary: "List the company's agents by system",
  description:
    "Board users of the company. The company's systems (built-in, then its own) as columns and one row per agent " +
    "with a cell per system: status, permission id and expiry. `canManage` is true for company owners and admins.",
  responses: { 200: sharedBody("CompanyAgentIntegrationsResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "post",
  path: "/api/agents/{agentId}/integrations/{key}",
  tags: ["agent-integrations"],
  summary: "Give an agent its own key for a system",
  description:
    "Company owners and admins. `key` is a built-in system or an active `custom-<slug>` system of the company. " +
    "`credentials` maps the system's variable names to values; optional variables may be left out, and a system " +
    "without a key takes none. Secret values are stored as company secrets bound to this agent alone; no response, " +
    "activity entry or log line carries a value. `limits` (what the agent may do alone and what needs a decision) " +
    "default to the system's recommended ones; `expiresAt` defaults to the system's renewal period (null: no expiry). " +
    "Activity: `agent.integration.granted`.",
  body: grantAgentIntegrationSchema,
  responses: {
    201: sharedBody("AgentIntegrationState", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: agentPermissionsManage,
    404: codedError("Not found: an unknown agent. `agent_integration_unknown`: an unknown or archived system.", ["agent_integration_unknown"]),
    409: codedError(
      "Conflict. `agent_integration_exists`: the agent already holds this system (`details.grantId`); renew or take " +
        "it back first. `agent_terminated` / `agent_pending_approval`: the agent is closed or not approved yet. " +
        "`agent_integration_definition_changed`: the system's variables changed meanwhile; try again.",
      ["agent_integration_exists"],
      ["agent_terminated"],
      ["agent_pending_approval"],
      ["agent_integration_definition_changed"],
    ),
    422: agentPermissionValuesRefusal,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/agent-integrations/{id}/test",
  tags: ["agent-integrations"],
  summary: "Check an agent's key",
  description:
    "Company owners and admins. Built-in systems with a provider check call the provider with the agent's key; a " +
    "company system gets an `env_binding` check (are its variables bound to the agent?) with no provider call. The " +
    "result is stored on the permission with its message and a stable code. Activity: `agent.integration.tested`.",
  responses: {
    200: sharedBody("AgentIntegrationState"),
    401: r.unauthorized,
    403: agentPermissionsManage,
    404: agentGrantNotFound,
    409: codedError("Conflict. `agent_integration_revoked`: the permission was taken back.", ["agent_integration_revoked"]),
    422: codedError("Unprocessable. `agent_integration_test_unavailable`: the system cannot be checked automatically.", ["agent_integration_test_unavailable"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/agent-integrations/{id}/rotate",
  tags: ["agent-integrations"],
  summary: "Renew an agent's key",
  description:
    "Company owners and admins; built-in and company systems alike. `credentials` holds the new values (some of the " +
    "system's variables are enough); `expiresAt` sets a new expiry. Activity: `agent.integration.rotated`.",
  body: rotateAgentIntegrationSchema,
  responses: {
    200: sharedBody("AgentIntegrationState"),
    400: r.badRequest,
    401: r.unauthorized,
    403: agentPermissionsManage,
    404: agentGrantNotFound,
    409: codedError("Conflict. `agent_integration_revoked`: the permission was taken back.", ["agent_integration_revoked"]),
    422: agentPermissionValuesRefusal,
  },
});

registerForkRoute({
  method: "delete",
  path: "/api/agent-integrations/{id}",
  tags: ["agent-integrations"],
  summary: "Take a permission back",
  description:
    "Company owners and admins. The agent's key is unbound from its environment and archived, not deleted, so the " +
    "access history stays. The answer adds a reminder (`message`, with `messageCode`/`messageParams`), such as to " +
    "delete the key at the provider too. Activity: `agent.integration.revoked`.",
  responses: {
    200: sharedBody("AgentIntegrationRevokeResponse"),
    401: r.unauthorized,
    403: agentPermissionsManage,
    404: agentGrantNotFound,
    409: codedError("Conflict. `agent_integration_revoked`: the permission was already taken back.", ["agent_integration_revoked"]),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/integration-definitions",
  tags: ["agent-integrations"],
  summary: "List the company's own systems",
  description:
    "Board users of the company. Systems the company defined (\"another system\"), each with the agents holding it; " +
    "`includeArchived=true` adds archived ones. `canManage` is true for company owners and admins.",
  query: z.object({ includeArchived: z.enum(["true"]).optional() }),
  responses: { 200: sharedBody("CompanyIntegrationDefinitionsResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/integration-definitions",
  tags: ["agent-integrations"],
  summary: "Define a system of the company",
  description:
    "Company owners and admins. A system that is not built in: its variables (name, secret or not, required or " +
    "not, labels and help in Turkish and English), key-creation steps, recommended limits and renewal period. The " +
    "key is `custom-<slug>`, derived from the name when left out, and never changes. Activity: " +
    "`company.integration_definition.created`.",
  body: createCompanyIntegrationDefinitionSchema,
  responses: {
    201: sharedBody("CompanyIntegrationDefinitionView", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: agentPermissionsManage,
    409: codedError("Conflict. `agent_integration_definition_exists`: the key is taken (archived keys stay taken).", ["agent_integration_definition_exists"]),
    422: integrationDefinitionVariableTaken,
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/integration-definitions/{id}",
  tags: ["agent-integrations"],
  summary: "Change a system of the company",
  description:
    "Company owners and admins; the key never changes. While agents hold the system, a variable they hold cannot be " +
    "removed or change between secret and plain (409 `agent_integration_definition_in_use`), and a new required " +
    "variable must first be added as optional and their keys renewed (409 " +
    "`agent_integration_definition_required_missing`). Activity: `company.integration_definition.updated`.",
  body: updateCompanyIntegrationDefinitionSchema,
  responses: {
    200: sharedBody("CompanyIntegrationDefinitionView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: agentPermissionsManage,
    404: integrationDefinitionNotFound,
    409: codedError(
      "Conflict. `agent_integration_definition_in_use` / `agent_integration_definition_required_missing`: agents hold " +
        "the system (`details.agents`, `details.variables`). `agent_integration_definition_archived`: the system is " +
        "archived.",
      ["agent_integration_definition_in_use"],
      ["agent_integration_definition_required_missing"],
      ["agent_integration_definition_archived"],
    ),
    422: integrationDefinitionVariableTaken,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/integration-definitions/{id}/archive",
  tags: ["agent-integrations"],
  summary: "Archive a system of the company",
  description:
    "Company owners and admins. Archives, never deletes: the key stays taken. Refused while any agent holds the " +
    "system (409 `agent_integration_definition_in_use`, naming the agents). Activity: " +
    "`company.integration_definition.archived`.",
  responses: {
    200: sharedBody("CompanyIntegrationDefinitionView"),
    401: r.unauthorized,
    403: agentPermissionsManage,
    404: integrationDefinitionNotFound,
    409: codedError(
      "Conflict. `agent_integration_definition_in_use`: agents hold the system (`details.agents`). " +
        "`agent_integration_definition_archived`: already archived.",
      ["agent_integration_definition_in_use"],
      ["agent_integration_definition_archived"],
    ),
  },
});

// Password reset links (doc/password-reset-links.md)

const passwordResetLinkResponseHeaders = {
  "Cache-Control": { schema: { type: "string", enum: ["no-store"] } },
  "Referrer-Policy": { schema: { type: "string", enum: ["no-referrer"] } },
};
const passwordResetLinkNotFound = because(r.notFound, "the link is invalid, expired or already used");
const passwordResetRateLimited = because(r.tooManyRequests, "too many lookups from this address; `Retry-After` says when to try again");

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/password-reset-access",
  tags: ["password-reset"],
  summary: "List which members the viewer may create a password reset link for",
  description:
    "Board users of the company. `actorCanCreate` is false unless the viewer owns this company or is an instance " +
    "admin; `members` is keyed by membership id, each with `canCreate` and the reason when not.",
  responses: { 200: sharedBody("PasswordResetAccessResponse"), 401: r.unauthorized, 403: r.forbidden },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/members/{memberId}/password-reset-links",
  tags: ["password-reset"],
  summary: "Create a one-time password reset link for a member",
  description:
    "A company owner who owns every company the member is an active member of, or an instance admin; never for " +
    "oneself, and owners and instance admins only by an instance admin. The link works once, for 24 hours, and " +
    "replaces the member's older links. Only the token's hash is stored. Activity: " +
    "`user.password_reset_link_created`.",
  responses: {
    201: sharedBody("PasswordResetLinkCreated", "Created"),
    401: r.unauthorized,
    403: because(r.forbidden, "an agent, or a creator these rules do not allow (the message says why)"),
    404: because(r.notFound, "no such member of this company"),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/password-reset/{token}",
  tags: ["password-reset"],
  summary: "Read what a password reset link resets",
  description:
    "Public: the token is the credential. The member's e-mail and name, the company and who created the link, and " +
    "when it expires. Rate-limited per address like invites; responses are not cached and send no referrer.",
  request: { params: z.object({ token: z.string() }) },
  responses: {
    200: { ...sharedBody("PasswordResetLinkSummary"), headers: passwordResetLinkResponseHeaders },
    404: passwordResetLinkNotFound,
    429: passwordResetRateLimited,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/password-reset/{token}",
  tags: ["password-reset"],
  summary: "Set a new password with a reset link",
  description:
    "Public: the token is the credential. Sets the new password (8–128 characters), uses up the link and signs the " +
    "member out on every device. Refused (403) when the creator may no longer reset this member's password. " +
    "Activity: `user.password_reset_completed`.",
  request: { params: z.object({ token: z.string() }), body: jsonBody(completePasswordResetSchema) },
  responses: {
    200: { ...sharedBody("PasswordResetCompleted"), headers: passwordResetLinkResponseHeaders },
    400: r.badRequest,
    403: because(r.forbidden, "the link's creator can no longer reset this password; ask for a new link"),
    404: passwordResetLinkNotFound,
    429: passwordResetRateLimited,
  },
});

// ─── Fork (finance): business finance (routes/business-finance.ts; the other finance routers follow below) ─────
//
// Operator guide: doc/business-finance.md (§5 permissions, §6 API). Success bodies are named after their
// packages/shared types. Every finance response is `Cache-Control: no-store`. Owner-only routes are listed in
// BOARD_ONLY_OPERATIONS; `GET .../access` stays open to board users and agents of the company. Refusals carry a
// stable `code` from `BUSINESS_FINANCE_ERROR_CODES`; owner-facing ones keep a Turkish `error` text. Activity
// details never carry amounts, names or secrets.

const businessFinanceNoStoreHeaders = {
  "Cache-Control": { schema: { type: "string", enum: ["no-store"] } },
};
const businessFinanceBody = (type: string, status = "Success") => ({
  ...sharedBody(type, status),
  headers: businessFinanceNoStoreHeaders,
});
const businessFinanceOwnerForbidden = codedError(
  "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
    "`business_finance_owner_required`: the route is for company owners only (admins and instance admins are not " +
    "owners here). `business_finance_agent_forbidden`: agents never use owner routes.",
  ["business_finance_owner_required"],
  ["business_finance_agent_forbidden"],
);
const businessFinanceSourceNotFound = forkNotFound(
  "a malformed or unknown company or source id, a source of another company, or an archived source.",
);

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/access",
  tags: ["business-finance"],
  summary: "Read the caller's Finans role, tabs and abilities",
  description:
    "Board users and agents of the company; never 403 for a member (role `none` hides the menu row). `role`: " +
    "`owner` (an active owner membership or the local board), `marketing_decider` (a decider of the room that " +
    "decides marketing), `agent_reader` (an agent listed in the settings' authorized agents, without a scoped key) " +
    "or `none`. `tabs` and `can` follow the role and the module switch (owners keep theirs while it is off); " +
    "`counts` is null for role `none` and for agents. Before an owner's counts, or a marketing decider's while the " +
    "module is on, the company's ended finance cards are settled (§10.6: written as the system actor " +
    "`business-finance-decisions`), so a card that expired unanswered is not counted. Read-only apart from that.",
  responses: {
    200: businessFinanceBody("BusinessFinanceAccess"),
    401: r.unauthorized,
    403: because(r.forbidden, "another company's agent, or a board user who is not a member of the company"),
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/settings",
  tags: ["business-finance"],
  summary: "Read the Finans settings",
  description:
    "Company owners only; works while the module is off. Every settings column in camelCase (a company without a " +
    "settings row reads as the defaults, `enabledAt: null`), `setup` (Kurulum progress) and `agentReaders`.",
  responses: {
    200: businessFinanceBody("BusinessFinanceSettings"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/settings",
  tags: ["business-finance"],
  summary: "Change the Finans settings",
  description:
    "Company owners only; works while the module is off and creates the settings row on first use. Every field is " +
    "optional. A partial `cashSettings` merges into the stored one (phase 3): a key it names takes its value, a key it " +
    "leaves out keeps the stored value, and the cash view fills the defaults for keys never set. A time-zone change " +
    "moves the waiting daily pulls of the connected server-pull sources and wakes the pull queue. Activity: " +
    "`business_finance.settings_updated` with the changed field names only.",
  body: businessFinanceSettingsUpdateSchema,
  responses: {
    200: businessFinanceBody("BusinessFinanceSettings"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
    422: codedError(
      "Unprocessable. `reporting_currency_fixed`: the reporting currency stays USD. `invalid_time_zone`: not an IANA " +
        "time zone. `thresholds_invalid`: the borderline minimum must be above 0 and below the profitable minimum. " +
        "`forecast_thresholds_invalid`: the 1-year target must be 1.00–10.00 and the stop probability below the keep " +
        "probability (plan 2026-12-04, K2 and K8). " +
        "`agent_not_in_company`: an authorized agent is not a non-terminated agent of this company.",
      ["reporting_currency_fixed"],
      ["invalid_time_zone"],
      ["thresholds_invalid"],
      ["forecast_thresholds_invalid"],
      ["agent_not_in_company"],
    ),
  },
});

for (const [action, summary, description] of [
  [
    "enable",
    "Switch the Finans module on",
    "Company owners only. Creates the settings row when missing, records who switched it on and creates the default " +
      "sources (manual expenses, manual income, Paperclip costs) when missing; wakes the pull queue. Idempotent: an " +
      "enabled module answers 200 with no activity. Activity: `business_finance.enabled`.",
  ],
  [
    "disable",
    "Switch the Finans module off",
    "Company owners only. Data stays; server pulls stop, device batches are refused and non-owners lose access; " +
      "wakes the pull queue. A module that is off answers 200 with no activity. Activity: `business_finance.disabled`.",
  ],
] as const) {
  registerForkRouteOptionalBody({
    method: "post",
    path: `/api/companies/{companyId}/business-finance/${action}`,
    tags: ["business-finance"],
    summary,
    description,
    body: businessFinanceEmptyBodySchema,
    responses: {
      200: businessFinanceBody("BusinessFinanceSettings"),
      400: r.badRequest,
      401: r.unauthorized,
      403: businessFinanceOwnerForbidden,
      404: forkCompanyNotFound,
    },
  });
}

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/sources",
  tags: ["business-finance"],
  summary: "List the Finans data sources",
  description:
    "Company owners only. One card per non-archived source with its status computed at read time (`late` after the " +
    "source's hours without data, `expiring` within 14 days of expiry, `error` with `credential_expired` once " +
    "expired, `error` with the check's code for a device source a failed re-check stopped), schedule, coverage of " +
    "`month` (default: the current month of the finance time zone), backfill progress, device and key state with the " +
    "last check of the shown key's setup, whether a stored key test is of the key's current vault version, provider " +
    "locks, the month's totals of manual and internal sources and the recurring invoice reminders. Secret metadata " +
    "only: never a key value.",
  query: z.object({ month: z.string().optional() }),
  responses: {
    200: businessFinanceBody("BusinessSourcesResponse"),
    400: codedError("Bad request. `invalid_query`: `month` is not YYYY-MM.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources",
  tags: ["business-finance"],
  summary: "Add a Finans data source for a product",
  description:
    "Company owners only. One source per service and product (`adapty`, `apple_ads`, `appsflyer` or `admob` in this " +
    "phase); a `digitalocean` source is one per company and its product is optional (none = the company's shared cost); the " +
    "key is `<service>-<product slug>` and the default name `<service> · <product>`. Every stored name, the default and a " +
    "typed one, drops backticks, `$`, `;`, `|`, `&`, `<`, `>`, `~`, backslashes, quotes, line breaks and control " +
    "characters and keeps at most 80 characters; a typed name left empty by that answers 422 `source_name_invalid`. " +
    "An `appsflyer` source needs `appId`, the app as AppsFlyer names it (`id` and the App Store number, at most 32 " +
    "characters; a missing or malformed one, or one sent for another service, is a 400); it never changes afterwards, " +
    "and one live source of the company reads an app (409 `source_app_taken`). An `admob` source needs `appId` as AdMob " +
    "shows it (`ca-app-pub-<digits>~<digits>`), with the same rules. A `digitalocean` source needs `projectNames` (1 to 10 " +
    "DigitalOcean project names as DigitalOcean spells them; it books only the invoice items of those projects, owner " +
    "decision 2026-12-01) and may name `replacesRecurringKey`, the manual recurring invoice it replaces (default " +
    "`servers:digitalocean`, or null). The source starts `not_connected`. Activity: `business_finance.source_created` " +
    "with ids only.",
  body: businessSourceCreateSchema,
  responses: {
    201: businessFinanceBody("BusinessSourceView", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound("a malformed or unknown company id, or an unknown product."),
    409: codedError(
      "Conflict. `source_exists`: the product already has a source of this service (DigitalOcean: the company already has " +
        "one). `source_app_taken`: another live AppsFlyer or AdMob source of the company reads this app " +
        "(`details.field: \"appId\"`).",
      ["source_exists"],
      ["source_app_taken", z.object({ code: z.literal("source_app_taken"), field: z.literal("appId") })],
    ),
    422: codedError(
      "Unprocessable. `source_name_invalid`: the typed name holds only characters the cleaning removes (`details.field: " +
        "\"name\"`; checked before any row). `service_not_available`: the service cannot be added in this phase. " +
        "`link_not_in_company`: the product belongs to another company.",
      ["source_name_invalid", z.object({ code: z.literal("source_name_invalid"), field: z.literal("name") })],
      ["service_not_available"],
      ["link_not_in_company"],
    ),
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}",
  tags: ["business-finance"],
  summary: "Change a Finans data source",
  description:
    "Company owners only. `pullLocalTime` (04:00–10:59 in the finance time zone) and `expiresAt` for server-pull " +
    "sources, `fieldMapping` for Adapty, `expectedAccountCount` for device sources, `lateAfterHours` and " +
    "`resetProviderLocks` for server-pull and device sources, `name` for any (cleaned like a new source's name; " +
    "422 `source_name_invalid` when the cleaning leaves it empty). A DigitalOcean source takes `projectNames` (new names " +
    "clear its stored test; a working source pauses until \"Dene\" and activation, and its history from `backfill_from` " +
    "is read again with the new names) and `replacesRecurringKey` (a `servers:` key, or null; on a source that already " +
    "owns its history, 409 `manual_overlap` while manual rows of that invoice wait on its days). A new pull time moves " +
    "the waiting daily pull and wakes the pull queue. Activity: `business_finance.source_updated` with the changed field " +
    "names.",
  body: businessSourceUpdateSchema,
  responses: {
    200: businessFinanceBody("BusinessSourceView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_wrong_mode`: the field does not apply to this source's kind. `manual_overlap`: manual rows of " +
        "the new replaced invoice wait on days the DigitalOcean source owns (`details.entries`); void them first.",
      ["source_wrong_mode"],
      ["manual_overlap"],
    ),
    422: codedError(
      "Unprocessable. `source_name_invalid`: the typed name holds only characters the cleaning removes (`details.field: " +
        "\"name\"`; checked before any row).",
      ["source_name_invalid", z.object({ code: z.literal("source_name_invalid"), field: z.literal("name") })],
    ),
  },
});

// ─── Fork (finance): key entry, device setup and the signed device routes ─────────────────────────────────────────
//
// routes/business-finance-key-entry.ts (§6.2.5), business-finance-device-setup.ts (§6.2.6) and
// business-finance-device.ts (§6.2.7, §9). The owner routes are in BOARD_ONLY_OPERATIONS and work while the module is
// off. The setup report stays `authenticated`: only the setup agent's bound run passes it. The four device routes
// are in PUBLIC_OPERATIONS (no board or agent credential) and carry the BusinessFinanceDeviceSignature scheme through
// `resolveOperationAuthLevel`. No request or response here carries a key value back, and every response, refusals
// included, is `Cache-Control: no-store`.

const businessFinanceSetupNotFound = forkNotFound("a malformed or unknown company or setup id, or a setup of another company.");
const businessFinanceRetryAfterHeaders = {
  ...businessFinanceNoStoreHeaders,
  "Retry-After": { description: "Seconds to wait before the next try", schema: { type: "integer" } },
};

/** The text of the BusinessFinanceDeviceSignature scheme: the four headers and the canonical string (§9.4). */
const businessFinanceDeviceSignatureDescription =
  "The Finans device signature (doc/business-finance.md §9.4). A device request carries exactly four headers and no " +
  "`Authorization` header, cookie or `Origin`: " +
  `\`${BUSINESS_DEVICE_HEADERS.keyId}\` (the device key id, a UUID), ` +
  `\`${BUSINESS_DEVICE_HEADERS.timestamp}\` (Unix time in seconds, at most ${BUSINESS_DEVICE_MAX_SKEW_SECONDS} seconds from the server clock), ` +
  `\`${BUSINESS_DEVICE_HEADERS.nonce}\` (16–64 characters of A–Z, a–z, 0–9, \`_\` and \`-\`, new for every request) and ` +
  `\`${BUSINESS_DEVICE_HEADERS.signature}\` (ECDSA P-256 / SHA-256 in IEEE P1363 form, 64 bytes, base64url without padding). ` +
  "The signature covers the canonical string, six lines joined with `\\n` and no trailing newline: " +
  `\`${BUSINESS_DEVICE_SIGNATURE_VERSION}\`, the method, the path and query exactly as sent (starting with \`/api/\`), ` +
  "the timestamp, the nonce, and the sha256 hex of the exact body bytes (of the empty string for a GET). Paperclip " +
  "stores only the device's public key; no bearer token exists.";

const businessFinanceDeviceUnauthorized = codedError(
  "Unauthorized: the signature does not prove the device. `device_signature_missing`: a header is missing or " +
    "malformed. `device_key_unknown`: no such device key. `device_key_revoked`: the key was revoked (after a rotation " +
    "the old key may repeat its identical rotate call for 10 minutes). `device_timestamp_skew`: the timestamp is more " +
    `than ${BUSINESS_DEVICE_MAX_SKEW_SECONDS} seconds from the server clock. \`device_signature_invalid\`: the signature ` +
    "does not verify over the canonical string. `device_nonce_reused`: the nonce was used within the last 10 minutes.",
  ["device_signature_missing"],
  ["device_key_unknown"],
  ["device_key_revoked"],
  ["device_timestamp_skew"],
  ["device_signature_invalid"],
  ["device_nonce_reused"],
);
const businessFinanceDeviceForbiddenText =
  "Forbidden. `device_sole_credential`: the request also carries an `Authorization`, `Cookie` or `Origin` header (the " +
  "device signature is the only credential). `device_key_wrong_company`: the key belongs to another company than the " +
  "path.";
const businessFinanceDeviceTooLarge = codedError(
  "Payload too large. `device_body_too_large`: the body is over 2 MB; send fewer days per request.",
  ["device_body_too_large"],
);
const businessFinanceDeviceNotJson = because(r.unsupportedMediaType, "the body is not `application/json`");
const businessFinanceDeviceLimited = {
  ...because(
    r.tooManyRequests,
    "more than 60 requests a minute from one address, or 120 an hour with one key; no `code`, and `Retry-After` " +
      "says when to try again",
  ),
  headers: businessFinanceRetryAfterHeaders,
};
const businessFinanceDeviceDraining = {
  description: "Service unavailable: the instance is preparing to sleep (`instance_preparing_to_sleep`); retry after `Retry-After`",
  content: r.serverError.content,
  headers: businessFinanceRetryAfterHeaders,
};
const businessFinanceDeviceCaller =
  "Device key only (security `BusinessFinanceDeviceSignature`): the device signature is the credential, and a board, " +
  "agent or browser credential sent along is refused (403 `device_sole_credential`). Company and source come from the " +
  "key; a path company that differs is refused.";

// Key entry (server-pull sources)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/secret-options",
  tags: ["business-finance"],
  summary: "List the vault secrets a server-pull source may use",
  description:
    "Company owners only; works while the module is off. The company's active company-scope vault secrets, selectable " +
    "ones first, each with whether it may be picked and why not (`bound_to_agent`, `in_use`) and how many agents and " +
    "other consumers use it (this source's own binding counts for neither). For an AppsFlyer source the key of the " +
    "company's other AppsFlyer sources may be picked and counts as no other use (one Finance token serves every app); " +
    "every other sharing is refused. Names, keys and version numbers only: never a secret value. Read-only.",
  responses: {
    200: businessFinanceBody("BusinessSecretOptionsResponse"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError("Conflict. `source_wrong_mode`: only server-pull sources take a vault secret.", ["source_wrong_mode"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/connect",
  tags: ["business-finance"],
  summary: "Save or pick the key of a server-pull source",
  description:
    "Company owners only. Exactly one of `credentials.value` (a new key: stored in the company vault and bound to the " +
    "source through its system binding; a key Finance made earlier is rotated, or replaced and archived when something " +
    "else uses it) or `secretId` (an active company secret with no other binding; for an AppsFlyer source the other " +
    "AppsFlyer sources of the company may share it, the one exception; a token typed again on the source that created " +
    "it is rotated in place for both apps). The value is taken once and never " +
    "returned: no response or activity row carries it, or the secret's id or name. The source moves to `setting_up` " +
    "with no passing test, no next pull and no lease; activation needs a passing test. A DigitalOcean key needs " +
    "`expiresAt`, the token's expiry date the owner types (400 `invalid_body`, `details.field: \"expiresAt\"`). An AdMob " +
    "value typed by hand (the fallback without an https public address) must be " +
    "`{\"v\":1,\"clientId\",\"clientSecret\",\"refreshToken\"}` (400 `invalid_body`, `details.field: \"credentials\"`), and a " +
    "DigitalOcean token is one printable word (400 `invalid_body`, `reason: \"digitalocean_token\"`); " +
    "\"Google'a bağlan\" saves the same JSON itself. An AdMob source's key may be shared with the company's other AdMob " +
    "sources, like AppsFlyer's. Activity: `business_finance.source_key_saved` `{ sourceId, mode, secretVersion }`.",
  body: businessSourceConnectSchema,
  responses: {
    200: businessFinanceBody("BusinessSourceView"),
    400: codedError(
      "Bad request: a body the schema refuses (no `code`), or `invalid_body`: a DigitalOcean key without `expiresAt`, a " +
        "DigitalOcean token that is not one printable word of 20 to 500 characters (`details: { field: \"credentials\", " +
        "reason: \"digitalocean_token\" }`), or an AdMob value that is not Finance's credentials JSON (`details.field`).",
      ["invalid_body", z.object({ code: z.literal("invalid_body"), field: z.enum(["expiresAt", "credentials"]) })],
    ),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound(
      "a malformed or unknown company or source id, an archived source, or a vault secret that is unknown or belongs " +
        "to another company.",
    ),
    409: codedError(
      "Conflict. `source_wrong_mode`: keys are entered only for server-pull sources. `business_finance_secret_shared`: " +
        "the picked secret is bound to an agent or to another consumer; enter a separate key for Finance.",
      ["source_wrong_mode"],
      ["business_finance_secret_shared"],
    ),
    422: codedError("Unprocessable. `secret_not_selectable`: the picked secret is not an active company secret.", ["secret_not_selectable"]),
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/test",
  tags: ["business-finance"],
  summary: "Test the saved key of an Adapty, AppsFlyer, AdMob or DigitalOcean source (\"Dene\")",
  description:
    "Company owners only. Reads the saved key through the source's system binding (the vault records the read) and " +
    "makes one small read of yesterday's totals in the finance time zone (two provider requests). Answers 200 `{ ok: true, day, " +
    "customersPaidCents, proceedsCents, netCents }`, or 200 `{ ok: false, code, message }` with a source error code " +
    "when the provider refused or failed. An AppsFlyer source reads the account's app list (the typed app id must be in " +
    "it, else `app_not_found`) and yesterday's UTC report (one day), and answers `{ ok: true, kind: \"attribution\", day, " +
    "appId, appName, currency, installs, clicks, impressions, costCents }` (`costCents` in the app's currency, null when " +
    "AppsFlyer sent none); an answer of an unexpected shape is `{ ok: false, code: \"response_shape\", message, seen: " +
    "{ part, names } }` with only the CSV header or app-list field names it carried, never a value or a URL. An AdMob " +
    "source refreshes its Google access token, reads its AdMob account and the app's report of the last 90 Los Angeles " +
    "days (no rows: `app_not_found`), and answers `{ ok: true, kind: \"admob\", day, appId, appName, currency, " +
    "earningsCents, daysWithData, timeZone }`; a refused or revoked Google grant is `auth_rejected`. A DigitalOcean source " +
    "first probes `GET /v2/droplets` (a token that can read Droplets has more than `billing:read`: `scope_too_broad`), then " +
    "reads the invoice list, the latest invoice's and the daily preview's items, and answers `{ ok: true, kind: " +
    "\"digitalocean\", projects, namesSeen, unassignedItems, invoice, estimate, previewReadable }` with only the chosen " +
    "projects' amounts; a chosen project the items do not carry is `{ ok: false, code: \"project_not_found\", seen: { " +
    "part: \"projects\", names } }` (project names only). A pass is " +
    "recorded (activation needs it) and reconnects a source in error " +
    "with a pull at once. At most 5 tests per source and minute (per process), " +
    `${BUSINESS_APPSFLYER_TESTS_PER_MINUTE} for an AppsFlyer source; the 409 checks come first and do not ` +
    "count. The key never leaves the server. Activity: `business_finance.source_tested` `{ sourceId, ok, code }`.",
  body: businessFinanceEmptyBodySchema,
  responses: {
    200: businessFinanceBody("BusinessSourceTestResult"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_wrong_mode`: only Adapty, AppsFlyer, AdMob and DigitalOcean server-pull sources have a test read. " +
        "`secret_missing`: no key is saved yet.",
      ["source_wrong_mode"],
      ["secret_missing"],
    ),
    429: {
      ...because(
        r.tooManyRequests,
        "a sixth test of this source within a minute (a second one for an AppsFlyer source); no `code`, and " +
          "`Retry-After` (also `details.retryAfterSeconds`) says when to try again",
      ),
      headers: businessFinanceRetryAfterHeaders,
    },
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/activate",
  tags: ["business-finance"],
  summary: "Connect a tested server-pull source and choose its history",
  description:
    "Company owners only. Needs an active designated key, bound to this source only (an AppsFlyer source's key may " +
    "also be bound to the company's other AppsFlyer sources), and a passing test of its " +
    "current vault version. `backfill`: from the first day of yesterday's month in the finance time zone (`month`; " +
    "UTC for an AppsFlyer or DigitalOcean source and Los Angeles for an AdMob source, their report days), " +
    "or of the month five (`6m`) or eleven (`12m`) months before it. The source becomes `connected`, the pull queue " +
    "is woken and the first pull starts at once; days already pulled are not pulled again. The key value is not read " +
    "here (only its vault status, version and bindings). An AdMob or DigitalOcean source owns its money from that day: " +
    "manual rows of the same money (AdMob: `in_app_ads` of its product or of none; DigitalOcean: `servers` of its " +
    "replaced recurring key) answer 409 `manual_overlap` with `details: { sourceId, from, total, entries }` (at most 200, " +
    "oldest first); void them and activate again. Activity: `business_finance.source_activated` " +
    "`{ sourceId, backfillFrom }` (an id and a day only).",
  body: businessSourceActivateSchema,
  responses: {
    200: businessFinanceBody("BusinessSourceView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_wrong_mode`: only server-pull sources are activated here. `source_not_tested`: no passing " +
        "test of the key's current vault version (none since the key was saved, or the key was rotated on the vault " +
        "page after its test). `secret_missing`: the designated key was deleted (`details.reason: \"missing\"`), or " +
        "archived or disabled on the vault page after its test (`\"inactive\"`); enter or pick a key again. " +
        "`business_finance_secret_shared`: the designated key is bound to an agent or another consumer too (the pull " +
        "would refuse it); enter a separate key for Finance. `binding_missing`: the source's own binding to the key is " +
        "gone; save the key again. Both are checked from the vault's binding rows, without reading the value. " +
        "`manual_overlap`: manual rows of the money the source will own (`details.entries`).",
      ["source_wrong_mode"],
      ["source_not_tested"],
      ["secret_missing", z.object({ code: z.literal("secret_missing"), reason: z.enum(["missing", "inactive"]) })],
      ["business_finance_secret_shared"],
      ["binding_missing"],
      ["manual_overlap"],
    ),
  },
});

// ─── Fork (finance) AdMob: Finance's own Google sign-in (§8.10.2) ────────────────────────────────────────────────
//
// routes/business-finance-oauth.ts. Owner only, like key entry; no agent path. Not the tool-access OAuth: its connections
// reach agents. The start body carries the owner's client secret and the callback's query the code and the state, so
// both are secret-sensitive for every method (§12.3).

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/oauth/google",
  tags: ["business-finance"],
  summary: "Read the redirect URI an AdMob source's Google web client lists",
  description:
    "Company owners only; works while the module is off. For an AdMob source: `{ available, redirectUri, code, scope }`. " +
    "`redirectUri` is this server's callback under its configured https public address (never taken from request " +
    "headers); the owner's own Google Cloud web client lists it as its only redirect URI. Without an https public " +
    "address `available` is false with `code: \"oauth_public_url_missing\"`: the owner pastes the credentials JSON " +
    `through \`connect\` instead. \`scope\` is \`${BUSINESS_ADMOB_OAUTH_SCOPE}\`. Read-only.`,
  responses: {
    200: businessFinanceBody("BusinessGoogleOauthInfo"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError("Conflict. `source_wrong_mode`: only AdMob sources sign in with Google.", ["source_wrong_mode"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/oauth/google/start",
  tags: ["business-finance"],
  summary: "Start \"Google'a bağlan\" for an AdMob source",
  description:
    "Company owners only. Body: the owner's own Google web client (`clientId`, `clientSecret`). Keeps the pending sign-in " +
    "(company, source, user, client, PKCE verifier, redirect URI) in this server's memory under the SHA-256 of a random " +
    "state, single use, for 10 minutes, and answers `{ authorizationUrl, redirectUri, expiresAt }`: Google's sign-in page " +
    `with scope \`${BUSINESS_ADMOB_OAUTH_SCOPE}\`, \`access_type=offline\`, \`prompt=consent\` and PKCE S256. Nothing is ` +
    "stored yet; the client secret is never echoed. A restart forgets pending sign-ins.",
  body: businessGoogleOauthStartSchema,
  responses: {
    200: businessFinanceBody("BusinessGoogleOauthStartResult"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_wrong_mode`: only AdMob sources sign in with Google. `oauth_public_url_missing`: this server has " +
        "no https public address for the redirect URI; paste the credentials JSON through `connect` instead.",
      ["source_wrong_mode"],
      ["oauth_public_url_missing"],
    ),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/business-finance/oauth/google/callback",
  tags: ["business-finance"],
  summary: "Finish \"Google'a bağlan\": Google sends the owner's browser back here",
  description:
    "The owner's browser, with its Paperclip session, coming back from Google's consent page. A cross-site navigation " +
    "first gets a same-origin page that repeats the request. Then the state is taken once (unknown, used or older than " +
    "10 minutes: `state_invalid`), the caller must be the user who started the sign-in and still own the company " +
    "(`owner_required`), and the code is exchanged with the PKCE verifier; Google's answer must carry a refresh token " +
    "(`refresh_token_missing`) and the AdMob report scope (`scope_missing`). The source's key is then saved like " +
    "`connect` (the vault and the source binding; `business_finance.source_key_saved`): " +
    "`{\"v\":1,\"clientId\",\"clientSecret\",\"refreshToken\"}`; access tokens are never stored. Every outcome is a 303 " +
    "redirect to the source's key page with `?google=<result>`, one of " +
    `${BUSINESS_GOOGLE_OAUTH_RESULTS.map((result) => `\`${result}\``).join(", ")} (an unknown state goes to Kaynaklar). ` +
    "`Cache-Control: no-store`, `Referrer-Policy: no-referrer`; the query is never logged.",
  request: { query: z.object({ state: z.string().optional(), code: z.string().optional(), error: z.string().optional(), scope: z.string().optional() }) },
  responses: {
    200: { description: "Same-origin continuation page (a cross-site navigation)" },
    303: { description: "Back to the source's key page with `?google=<result>`" },
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/pull-now",
  tags: ["business-finance"],
  summary: "Pull a connected server-pull source at once",
  description:
    "Company owners only. Moves the source's next pull to now and wakes the pull queue. A source in error is retried " +
    "with a test instead. Activity: `business_finance.source_pull_requested` (ids only).",
  body: businessFinanceEmptyBodySchema,
  responses: {
    200: businessFinanceBody("BusinessSourceView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_wrong_mode`: only server-pull sources are pulled by Paperclip. `source_not_connected`: the " +
        "source is not stored as connected. `source_pull_running`: a pull holds the source now; try again when it ends.",
      ["source_wrong_mode"],
      ["source_not_connected"],
      ["source_pull_running"],
    ),
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/disconnect",
  tags: ["business-finance"],
  summary: "Disconnect a server-pull or device source",
  description:
    "Company owners only. Server pull: removes the source's system binding (reads fail at once), archives a key " +
    "Finance created and leaves a picked vault secret alone, and clears the key, schedule and lease; a running pull " +
    "drops its result. Device push: revokes every key of the source (`reason: \"leak_suspected\"` records that " +
    "reason) and cancels the open setup and its tasks. Data stays. Activity: `business_finance.source_disconnected` " +
    "`{ sourceId, secretArchived, keysRevoked, setupCancelled }` (flags and counts, never the secret's id or name).",
  body: businessSourceDisconnectSchema,
  responses: {
    200: businessFinanceBody("BusinessSourceView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError("Conflict. `source_wrong_mode`: manual and Paperclip sources have no connection.", ["source_wrong_mode"]),
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/archive",
  tags: ["business-finance"],
  summary: "Remove a source that takes no data (\"Kaynağı kaldır\")",
  description:
    "Fork (owner 2026-12-03). Company owners only. Only a source that takes no data now: a device source that is " +
    "`not_connected` or `setting_up` (its keys are revoked with `source_archived` and an open setup is cancelled with " +
    "its tasks), or a server-pull source that is `not_connected` with no key bound. The row stays with `archived_at`: " +
    "it accepts nothing and is hidden, the ledger keeps what it booked, and its key is never reused. Activity: " +
    "`business_finance.source_archived` `{ sourceId, service, keysRevoked, setupCancelled }`.",
  body: businessFinanceEmptyBodySchema,
  responses: {
    204: r.noContent,
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_already_connected`: the source takes data; disconnect it first. `source_wrong_mode`: manual " +
        "and Paperclip sources cannot be removed.",
      ["source_already_connected"],
      ["source_wrong_mode"],
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/resend",
  tags: ["business-finance"],
  summary: "Read a source again from a day (\"Şu günden yeniden çek\")",
  description:
    "Company owners only. `from` lies between yesterday (finance time zone) and 400 days back for a server pull, or " +
    "88 days back for a device (Apple keeps 88 days of reports). A waiting earlier day is kept. A server pull re-reads " +
    "from that day to yesterday, oldest first, starting at once; rows are updated in place with their history. Its " +
    "returns data is read again too, after the ledger days: the campaign cohorts of the install days from 60 days " +
    "before `from`, the funnel and the Adapty screens' revenue from `from` (a provider's recalculation reaches the " +
    "returns and the campaign money). A device reads the day back as `resumeFromDay` on its next status call. The card " +
    "shows `resend` progress (the ledger days); no figure is returned here. Activity: " +
    "`business_finance.resend_requested` `{ sourceId, from, requestedAt }` (an id, a day and the request's instant only).",
  body: businessSourceResendSchema,
  responses: {
    200: businessFinanceBody("BusinessSourceView"),
    400: because(
      r.badRequest,
      "a validation error, or `from` outside the allowed days (no `code`; `details` names `field`, `min` and `max`)",
    ),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError(
      "Conflict. `source_wrong_mode`: manual and Paperclip sources are not read again. `source_not_connected`: a " +
        "server-pull source that is neither connected nor in error.",
      ["source_wrong_mode"],
      ["source_not_connected"],
    ),
  },
});

// Device setup (device-push sources)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/device-candidates",
  tags: ["business-finance"],
  summary: "List the agents and devices that may set up a device source",
  description:
    "Company owners only; device-push sources. Every non-terminated agent pinned to an environment, with that " +
    "environment, its device and availability, whether a setup may start there and why not (`agent_not_pinned`, " +
    "`agent_inactive`, `environment_not_allowed`, `apple_device_in_use`). Read-only; creates no device row.",
  responses: {
    200: businessFinanceBody("BusinessDeviceCandidatesResponse"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError("Conflict. `source_wrong_mode`: the source is not set up on a device.", ["source_wrong_mode"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/device-setup",
  tags: ["business-finance"],
  summary: "Start a device setup (\"Bu cihazda başlat\")",
  description:
    "Company owners only; device-push sources with a product. Opens a setup session for 7 days and a fixed task for " +
    "the agent on that device whose only command is " +
    `\`${BUSINESS_DEVICE_KIT_COMMAND} setup --setup <setupId>\`, ` +
    "wakes the agent and moves the source to `setting_up`. `restart: true` supersedes an open setup. The task text " +
    "carries no key, provider id or name: its title and lines are fixed words, the source key and the setup id. " +
    "Activity: `business_finance.device_setup_started` with ids only (and " +
    "`business_finance.device_setup_superseded` on a restart).",
  body: businessDeviceSetupStartSchema,
  responses: {
    201: businessFinanceBody("BusinessDeviceSetupView", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound("a malformed or unknown company or source id, an archived source, or an unknown agent."),
    409: codedError(
      "Conflict. `device_setup_open`: the source has an open setup (send `restart: true` to replace it). " +
        "`source_wrong_mode`: the source is not set up on a device, or has no product.",
      ["device_setup_open"],
      ["source_wrong_mode"],
    ),
    422: codedError(
      "Unprocessable. `agent_not_pinned`: the agent is not pinned to this environment. `agent_inactive`: the agent is " +
        "paused or otherwise not active. `environment_not_allowed`: the company may not run work there, or the run " +
        "would go elsewhere. `apple_device_in_use`: the device already serves another product's Apple Ads source. " +
        "`link_not_in_company`: the agent belongs to another company.",
      ["agent_not_pinned"],
      ["agent_inactive"],
      ["environment_not_allowed"],
      ["apple_device_in_use"],
      ["link_not_in_company"],
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/sources/{sourceId}/setup",
  tags: ["business-finance"],
  summary: "Read a device source and its displayed setup",
  description:
    "Company owners only; device-push sources. The source card and one setup (`null` before the first): the open " +
    "setup, else the setup that holds the source's live key (the active key, else one a failed re-check stopped), " +
    "else the newest. The effective status (a setup that has not activated reads `expired` past its expiry; an " +
    "`active` one never expires), the setup task and the latest re-check task (`recheckTask`), the run state, the " +
    "reported public keys " +
    "and fingerprints, the last check, the steps (`note: \"reused\"` when the provider key was reused and the check " +
    "passed) and `kitDrift` against the expected kit in the settings (a warning, never a block). Public keys only; " +
    "read-only.",
  responses: {
    200: businessFinanceBody("BusinessSourceSetupResponse"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceSourceNotFound,
    409: codedError("Conflict. `source_wrong_mode`: the source is not set up on a device.", ["source_wrong_mode"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/device-setups/{setupId}/report",
  tags: ["business-finance"],
  summary: "Report the device's public keys from the setup run",
  description:
    "Only the setup agent's run: a task-run JWT of an agent of this company that is bound to the setup (its agent, a " +
    "running run on the setup or re-check task, an active lease on the setup's environment). Every other caller, the " +
    "board included, and every caller naming a missing or another company's setup, gets the same 403 " +
    "`setup_agent_required`, so the answer never tells whether a setup exists. The kit sends public keys and fingerprints only (`kind: " +
    "\"keys\"`), or a failure code (`kind: \"failure\"`, accepted while the setup waits for the keys; the answer is " +
    "then `{ setupId, sourceId, status: \"failed\", failureCode }`). A secret detector refuses private keys, tokens and " +
    "over-long fields before the schema. A provider key that another source of the same company uses is refused " +
    "(one device serves one Apple Ads source; a new setup of the same source may reuse its key). The device key is " +
    "stored `pending`; the answer names the signed routes and " +
    "the server's public URL. Activity: `business_finance.device_keys_reported` (fingerprints), " +
    "`business_finance.device_report_rejected` (`code` and a fixed `reason`, never a value) or " +
    "`business_finance.device_setup_failed`.",
  body: businessDeviceReportSchema,
  responses: {
    200: businessFinanceBody("BusinessDeviceReportResponse"),
    400: r.badRequest,
    401: r.unauthorized,
    403: codedError(
      "Forbidden. `setup_agent_required`, one fixed answer: the caller is not a run token of this company, the setup " +
        "is missing or another company's, or the caller is not the setup's bound run. Only the last writes " +
        "`business_finance.device_report_rejected`, at most once per agent and setup per hour (no code: a caller outside the " +
        "company).",
      ["setup_agent_required"],
    ),
    404: forkNotFound("a malformed company or setup id (a missing setup answers 403 `setup_agent_required`)."),
    409: codedError(
      "Conflict. `device_setup_closed`: the setup is closed or expired, or its source is gone. " +
        "`device_keys_already_reported`: other keys (or a failure after the keys) for a setup that has its keys. " +
        "`device_provider_key_in_use`: another source of this company uses the provider key (its open setup, or the " +
        "setup that holds its device key); the setup then ends `failed` with this code. `device_key_in_use`: the " +
        "device key is already registered.",
      ["device_setup_closed"],
      ["device_keys_already_reported"],
      ["device_provider_key_in_use"],
      ["device_key_in_use"],
    ),
    422: codedError(
      "Unprocessable. `device_report_invalid`: a secret value, an over-long field, or a key that is not an EC P-256 " +
        "SPKI public key (or the same key twice).",
      ["device_report_invalid"],
    ),
  },
});

for (const [action, summary, description, conflict] of [
  [
    "provider-done",
    "Confirm the provider step of a device setup (\"Yaptım\")",
    "Company owners only. The owner added the provider public key in the provider's console: `keys_reported` becomes " +
      "`provider_done`. Activity: `business_finance.device_provider_confirmed` `{ setupId, sourceId }`.",
    codedError("Conflict. `device_setup_wrong_state`: the setup is not waiting for this step.", ["device_setup_wrong_state"]),
  ],
  [
    "recheck",
    "Run the device check again (\"Tekrar kontrol et\")",
    "Company owners only. Opens a fixed task for the setup's agent whose only command is " +
      `\`${BUSINESS_DEVICE_KIT_COMMAND} check --source <sourceKey>\` ` +
      "and wakes the agent. The path's setup names the source; the task goes to the open setup when it can be " +
      "checked (after the keys: `keys_reported`, `provider_done`, `check_failed`, `active`), else to the setup that " +
      "holds the source's live key (connected or active; a working source can be checked again), whose key is not " +
      "revoked. The answer is that setup's view. Activity: `business_finance.device_recheck_requested` " +
      "`{ setupId, sourceId, issueId }` (with `requestedSetupId` when the task went to another setup).",
    codedError(
      "Conflict. `device_setup_wrong_state`: the setup is not open or connected after the keys, or its key was " +
        "revoked. `device_recheck_open`: a re-check task is still open.",
      ["device_setup_wrong_state"],
      ["device_recheck_open"],
    ),
  ],
  [
    "cancel",
    "Cancel a device setup (\"Kurulumu iptal et\")",
    "Company owners only. Closes an open setup that has not activated and cancels its open tasks; its pending key is " +
      "revoked (`setup_cancelled`). An activated setup (`active`: its key works) is not cancelled here: disconnecting " +
      "the source stops it. Activity: `business_finance.device_setup_cancelled` `{ setupId, sourceId }`.",
    codedError(
      "Conflict. `device_setup_closed`: the setup is already closed. `device_setup_wrong_state`: the setup activated " +
        "(its key works); disconnect the source to stop it.",
      ["device_setup_closed"],
      ["device_setup_wrong_state"],
    ),
  ],
] as const) {
  registerForkRouteOptionalBody({
    method: "post",
    path: `/api/companies/{companyId}/business-finance/device-setups/{setupId}/${action}`,
    tags: ["business-finance"],
    summary,
    description,
    body: businessFinanceEmptyBodySchema,
    responses: {
      200: businessFinanceBody("BusinessDeviceSetupView"),
      400: r.badRequest,
      401: r.unauthorized,
      403: businessFinanceOwnerForbidden,
      404: businessFinanceSetupNotFound,
      409: conflict,
    },
  });
}

// Signed device routes (the device signature is the credential)

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/device/check",
  tags: ["business-finance"],
  summary: "Prove the device's provider access (device check)",
  description:
    `${businessFinanceDeviceCaller} Signed with the setup's pending (or active) key, while the setup is ` +
    "`keys_reported`, `provider_done`, `check_failed`, `active` or `connected` (a working source can be checked again). " +
    "The body is the scope proof only (`kit`, `scope`, `credentialExpiresAt`; strict, no provider ids; after a failed " +
    "read the other scope fields may be 0, empty or null). Apple Ads rule, in order: `readOk` (`read_failed`), the " +
    "expected account count (`account_count`), read-only roles only (`scope_too_broad`). A pass activates the key (or " +
    "keeps it active), connects the source, refreshes the stored proof and answers `{ activated: true, keyState: " +
    "\"active\", sourceId, schedule, … }`. A fail answers `{ activated: false, code, keyState }`: on an active key " +
    "`read_failed` is a warning and the key stays `active`; `account_count` and `scope_too_broad` put it back to " +
    "`pending` until a check passes. Activity (system `business-finance-device`): `business_finance.device_checked`, " +
    "`business_finance.device_key_activated` on an activation and `business_finance.device_key_suspended` when an " +
    "active key goes back to pending, with ids, fingerprints, codes and counts only. The check works while the module " +
    "is off, so a setup started during set-up activates; its batches wait until the module is on.",
  body: businessDeviceCheckSchema,
  responses: {
    200: businessFinanceBody("BusinessDeviceCheckResponse"),
    400: r.badRequest,
    401: businessFinanceDeviceUnauthorized,
    403: codedError(businessFinanceDeviceForbiddenText, ["device_sole_credential"], ["device_key_wrong_company"]),
    409: codedError(
      "Conflict. `device_setup_closed`: the key's setup is in another state or expired, or no longer names this key " +
        "(a key made by rotation takes over its predecessor's setup). `source_not_accepting`: the source is archived " +
        "or not a device source.",
      ["device_setup_closed"],
      ["source_not_accepting"],
    ),
    413: businessFinanceDeviceTooLarge,
    415: businessFinanceDeviceNotJson,
    429: businessFinanceDeviceLimited,
    503: businessFinanceDeviceDraining,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/device/ingest",
  tags: ["business-finance"],
  summary: "Send a batch of the device's daily figures",
  description:
    `${businessFinanceDeviceCaller} Signed with the active key. Whole days (at most 31) of the device's report: Apple ` +
    "Ads spend per day, campaign and country (estimated `ad_spend` ledger rows) and the `ad_*` measures. The batch is " +
    "authoritative for its window (a missing row is zero) and idempotent (the same batch twice leaves the rows as " +
    "they were). Phase 3: a ledger row of a closed month never changes; a re-sent value that differs, a row the window " +
    "no longer carries and a new row of that month are booked as prior-period adjustments on the first day of the " +
    "first open month (counted in `ledger.adjusted`), under the company's month lock (shared). The first batch locks " +
    "the currency and the report time zone. A refused batch shows the source as " +
    "\"Hata\". The answer carries counts and the next `resumeFromDay` only: the key reads no figures back. Activity (system " +
    "`business-finance-device`): `business_finance.device_ingested` with counts, never amounts or campaign names.",
  body: businessDeviceIngestSchema,
  responses: {
    200: businessFinanceBody("BusinessDeviceIngestResponse"),
    400: r.badRequest,
    401: businessFinanceDeviceUnauthorized,
    403: codedError(
      `${businessFinanceDeviceForbiddenText} \`device_key_pending\`: the key is not active yet (only the check is ` +
        "open to it). `source_scope`: the batch carries rows this source may not write.",
      ["device_sole_credential"],
      ["device_key_wrong_company"],
      ["device_key_pending"],
      ["source_scope"],
    ),
    409: codedError(
      "Conflict. `source_not_accepting`: the source is archived or not a device source. `business_finance_disabled`: " +
        "the module is off. `currency_changed` / `timezone_changed`: the batch's currency or report time zone differs " +
        "from the locked one until the owner resets the locks.",
      ["source_not_accepting"],
      ["business_finance_disabled"],
      ["currency_changed"],
      ["timezone_changed"],
    ),
    413: businessFinanceDeviceTooLarge,
    415: businessFinanceDeviceNotJson,
    422: codedError(
      "Unprocessable. `ingest_rows_invalid`: rows outside the window or repeated (`details` lists the first indexes " +
        "into `rows`, never values), or more entries than a device batch may carry (reason `too_many_rows`, list " +
        "`rows` or `campaigns`: at most 5,000 campaigns, and more rows than a 2 MB body holds). `fx_rate_missing`: " +
        "no exchange rate for a non-USD currency.",
      ["ingest_rows_invalid"],
      ["fx_rate_missing"],
    ),
    429: businessFinanceDeviceLimited,
    503: businessFinanceDeviceDraining,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/device/rotate",
  tags: ["business-finance"],
  summary: "Replace the device key",
  description:
    `${businessFinanceDeviceCaller} Signed with the active key. Registers a new EC P-256 public key and revokes the old ` +
    "one (`rotated`) in one step; the new key is active at once and takes over the old key's setup, so the device " +
    "check keeps working with it. For 10 minutes the old key may repeat the identical call and gets the same answer. " +
    "Public key only: the secret detector refuses anything else. It works while the module is off (only batches " +
    "wait for the switch). Activity (system `business-finance-device`): `business_finance.device_key_rotated` with " +
    "the setup id and the two fingerprints.",
  body: businessDeviceRotateSchema,
  responses: {
    200: businessFinanceBody("BusinessDeviceRotateResponse"),
    400: r.badRequest,
    401: businessFinanceDeviceUnauthorized,
    403: codedError(
      `${businessFinanceDeviceForbiddenText} \`device_key_pending\`: only an active key rotates.`,
      ["device_sole_credential"],
      ["device_key_wrong_company"],
      ["device_key_pending"],
    ),
    409: codedError(
      "Conflict. `device_key_in_use`: the new key is already registered; make a new one. `source_not_accepting`: the " +
        "source is archived or not a device source.",
      ["device_key_in_use"],
      ["source_not_accepting"],
    ),
    413: businessFinanceDeviceTooLarge,
    415: businessFinanceDeviceNotJson,
    422: codedError(
      "Unprocessable. `device_report_invalid`: a secret value, or a key that is not an EC P-256 SPKI public key.",
      ["device_report_invalid"],
    ),
    429: businessFinanceDeviceLimited,
    503: businessFinanceDeviceDraining,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/device/status",
  tags: ["business-finance"],
  summary: "Read the device's schedule and resume day",
  description:
    `${businessFinanceDeviceCaller} Signed with the active key. The key state, the daily schedule (05:00 UTC), the day ` +
    "to send from (`resumeFromDay`: the earlier of a requested re-read day and the day after the last delivered day, " +
    "else 88 days back, and never more than 88 days back), the " +
    "window limits, the locked currency and report time zone and the server time. No other data is readable with the " +
    "key, and the only write is the key's last use. It answers while the module is off too (batches do not).",
  responses: {
    200: businessFinanceBody("BusinessDeviceStatusResponse"),
    401: businessFinanceDeviceUnauthorized,
    403: codedError(
      `${businessFinanceDeviceForbiddenText} \`device_key_pending\`: the key is not active yet (only the check is open ` +
        "to it).",
      ["device_sole_credential"],
      ["device_key_wrong_company"],
      ["device_key_pending"],
    ),
    409: codedError("Conflict. `source_not_accepting`: the source is archived or not a device source.", ["source_not_accepting"]),
    429: businessFinanceDeviceLimited,
    503: businessFinanceDeviceDraining,
  },
});

// ─── Fork (finance): phase 1b — areas, ledger and rates, budgets, decision cards and summaries ─────────────────────
//
// routes/business-finance-areas.ts (§6.3.1), business-finance-ledger.ts (§6.3.2, §6.3.3), business-finance-budgets.ts
// (§6.3.5), business-finance-cards.ts (§6.3.5, §6.3.6, §10) and business-finance-summary.ts (§6.3.4, §6.3.7). Owner
// routes are in BOARD_ONLY_OPERATIONS and work while the module is off. The reads and writes open to marketing deciders
// and authorized agents stay `authenticated`; their routes refuse other callers, and non-owners while the module is off.
// Every response, refusals included, is `Cache-Control: no-store`; no activity row carries an amount, a name or a note.

const businessFinanceMonthInvalid = codedError("Bad request. `invalid_query`: `month` is not YYYY-MM.", ["invalid_query"]);
/** Fork (finance campaign panel, 2026-12-03): the detail's and the keywords' query, documented without its refinements. */
const businessReturnDetailDocQuery = z.object({
  month: z.string().optional().describe("YYYY-MM: the month of the funnel and the country table (default: the current month)."),
  from: z.string().optional().describe("YYYY-MM-DD: the first install day counted (send with `to`)."),
  to: z.string().optional().describe("YYYY-MM-DD: the last install day counted (send with `from`; at most 366 days)."),
});
const businessFinanceReaderForbidden = codedError(
  "Forbidden: a caller outside the company, or a viewer's write (company access, no code). `business_finance_forbidden`: " +
    "the caller is neither a company owner, nor a decider of the room that decides marketing, nor an authorized agent.",
  ["business_finance_forbidden"],
);
const businessFinanceDisabledForReaders = codedError(
  "Conflict. `business_finance_disabled`: the module is off; until an owner switches it on only owners use Finans.",
  ["business_finance_disabled"],
);
const businessFinanceAreaNotFound = forkNotFound("a malformed or unknown company or area id, or an area of another company.");
const businessFinanceAreaLinkNotFound = forkNotFound(
  "a malformed or unknown company or area id, an area of another company, or an unknown product or room (an archived " +
    "room counts as missing).",
);
/**
 * Phase 2 (2026-11-29): an area of a channel whose spend a per-product source reports names one product
 * (`businessAreaNeedsProduct`), since that spend joins only the area of its exact channel and product.
 */
const businessFinanceAreaProductRequired = [
  "area_product_required",
  z.object({ code: z.literal("area_product_required"), field: z.literal("projectId") }),
] as const;
const businessFinanceAreaProductText =
  "`area_product_required`: an Apple Ads, Meta, Google Ads or TikTok area without a product (`details.field: " +
  "\"projectId\"`; checked after every other refusal), since that channel's spend joins only the area of its own product.";
const businessFinanceAreaLinkElsewhere = codedError(
  `Unprocessable. \`link_not_in_company\`: the product or room belongs to another company (\`details.field\`). ${businessFinanceAreaProductText}`,
  ["link_not_in_company", z.object({ code: z.literal("link_not_in_company"), field: z.enum(["projectId", "departmentId"]) })],
  businessFinanceAreaProductRequired,
);
/**
 * Decision B of the phase-1b review (2026-11-29): ad spend that arrived before its area joins it in the same write.
 * Phase 3: only rows of months that are not closed, under the month lock (`ledger-default-area.ts`).
 */
const businessFinanceAreaAttachClosedMonths =
  "A closed month's rows stay as they are; the attach holds the company's month lock (shared), so no month closes " +
  "during it.";
const businessFinanceAreaAttachText =
  "The ad spend of the area's channel and product that has no area yet joins it in the same transaction. " +
  businessFinanceAreaAttachClosedMonths;
/** Decision 5 (2026-11-29): one live area per channel and product; `details.areaId` names the area that holds the pair. */
const businessFinanceAreaPairTaken = [
  "area_channel_product_taken",
  z.object({ code: z.literal("area_channel_product_taken"), areaId: z.string().uuid() }),
] as const;
const businessFinanceProjectNamesNote =
  "For a caller who is not an owner, the name of a product the caller may not read in the company (the `project:read` " +
  "check, such as a private project without the caller as a member) is left out as `projectName: null`; owners see " +
  "every name.";
const businessFinanceSettlesCards =
  "Settles the company's ended finance cards first (§10.6: cards that expired, were superseded or withdrawn, or were " +
  "answered without the hook; at most 50 per read, written as the system actor `business-finance-decisions`; a \"no\" " +
  "whose route outcome is not recorded yet is left to the answer hook for two minutes), then sends a budget left " +
  "`requested` with no open card back to a draft (activity `business_finance.budget_request_closed` with `stale: true`), " +
  "and gives the deciders and the active owners of an open card on a private product the read grant on its host task " +
  "they lack (activity `issue_access_grant.created`).";
const businessFinanceEntryBadRequest = because(
  r.badRequest,
  "a validation error, or an uncoded refusal with `details.field`: `attachmentAssetId` (the invoice is not a PDF, JPEG " +
    "or PNG; also `details.contentType`) or `adjustsMonth` (sent for an open month, or naming another month than the " +
    "day's closed month)",
);
const businessFinanceEntryUnprocessable = codedError(
  "Unprocessable. `category_not_manual`: the category comes from a source and is not typed by hand. `area_required`: a " +
    "marketing category needs an area. `area_not_allowed`: the category is not written to a marketing area. " +
    "`area_channel_mismatch`: the area's channel does not take this category. `link_not_in_company`: the area, product, " +
    "campaign or invoice belongs to another company (`details.field`). `vendor_required`: a recurring row needs a " +
    "vendor. `fx_rate_missing`: no rate for the currency on or before the day; type one in Ayarlar first.",
  ["category_not_manual"],
  ["area_required"],
  ["area_not_allowed"],
  ["area_channel_mismatch"],
  ["link_not_in_company"],
  ["vendor_required"],
  ["fx_rate_missing"],
);
const businessFinanceCardRunForbidden =
  "`agent_run_cancelled` / `case_handoff_run_yielded`: the agent's run was cancelled or handed its task on (checked in " +
  "the card's transaction).";

// Areas

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/areas",
  tags: ["business-finance"],
  summary: "List the marketing areas",
  description:
    "Company owners, deciders of the room that decides marketing and authorized agents; non-owners only while the " +
    "module is on. Live areas (`draft`, `active`) by sort order with the product name and the plan in effect this " +
    "month (`currentPlan`, carry-over included); archived areas only with `includeArchived=true`, listed last with " +
    `\`currentPlan: null\`. ${businessFinanceProjectNamesNote} Read-only.`,
  query: businessAreasQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessAreasResponse"),
    400: codedError("Bad request. `invalid_query`: `includeArchived` is given and is not `true`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/areas",
  tags: ["business-finance"],
  summary: "Add a marketing area",
  description:
    "Company owners only; works while the module is off. Always a `draft` (an area becomes `active` when its first " +
    "budget is approved). The name is cleaned to one line of at most 80 characters (a name with no visible character " +
    "left is a 400); without a typed `key` the area takes the first free slug of its name (`<slug>`, `<slug>-2`, …); " +
    "`returnMeasure` defaults from the channel; without `sortOrder` the area goes after the existing ones. One live " +
    "area per channel and product; an Apple Ads, Meta, Google Ads or TikTok area names its product. " +
    `${businessFinanceAreaAttachText} Activity: \`business_finance.area_created\` \`{ areaId, key, channel, projectId }\`, ` +
    "plus `attachedEntries` (a count) when earlier ad spend joined.",
  body: businessAreaCreateSchema,
  responses: {
    201: businessFinanceBody("BusinessArea", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound("a malformed or unknown company id, or an unknown product or room (an archived room counts as missing)."),
    409: codedError(
      "Conflict. `area_key_taken`: an area of the company, archived ones included, holds the typed key " +
        "(`details.field: \"key\"`). `area_channel_product_taken`: a live area of the same channel and product exists " +
        "(`details.areaId`; a null product is a pair of its own, and an archived area frees its pair).",
      ["area_key_taken", z.object({ code: z.literal("area_key_taken"), field: z.literal("key") })],
      businessFinanceAreaPairTaken,
    ),
    422: businessFinanceAreaLinkElsewhere,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/areas/apply-template",
  tags: ["business-finance"],
  summary: "Create the default marketing areas from a template",
  description:
    "Company owners only; works while the module is off. `app_company`: one `Apple Ads · {product}` area per live, " +
    "open product (archived and private projects left out), then the shared areas for creative production, store page " +
    "work and content and influencers, all as drafts. An item whose key exists, or whose channel and product already " +
    "have a live area, is skipped, so applying the template again adds no area. The ad spend that has no area yet " +
    `joins the new area of its channel and product in the same transaction. ${businessFinanceAreaAttachClosedMonths} ` +
    "Answers 200 `{ created, skipped }` " +
    "(`skipped`: the template keys not created). Activity: `business_finance.areas_template_applied` `{ created }` on " +
    "the company, plus `attachedEntries` (a count) when earlier ad spend joined, only when an area was created.",
  body: businessAreaTemplateSchema,
  responses: {
    200: businessFinanceBody("BusinessAreaTemplateResult"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/companies/{companyId}/business-finance/areas/{areaId}",
  tags: ["business-finance"],
  summary: "Change a marketing area",
  description:
    "Company owners only; works while the module is off. Every field is optional; the key never changes (a `key` in " +
    "the body is a 400) and an archived area takes no change. A new channel must fit the area's live ledger rows and " +
    "mapped campaigns; a return measure left at the old channel's default moves to the new channel's default. One live " +
    "area per channel and product; a new channel or product may not leave an Apple Ads, Meta, Google Ads or TikTok " +
    "area without a product (an older shared area keeps working for its other fields). When the channel or the product " +
    "changes, the ad spend of the new pair that has no area yet joins the area in the same transaction. " +
    `${businessFinanceAreaAttachClosedMonths} Activity: ` +
    "`business_finance.area_updated` `{ areaId, changed }`, plus `attachedEntries` (a count) when earlier ad spend " +
    "joined, only when a field changed.",
  body: businessAreaUpdateSchema,
  responses: {
    200: businessFinanceBody("BusinessArea"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceAreaLinkNotFound,
    409: codedError(
      "Conflict. `area_archived`: the area is archived. `area_channel_product_taken`: a new channel or product would " +
        "give the area the pair of another live area (`details.areaId`).",
      ["area_archived"],
      businessFinanceAreaPairTaken,
    ),
    422: codedError(
      "Unprocessable. `link_not_in_company`: the product or room belongs to another company (`details.field`). " +
        "`area_channel_mismatch`: the new channel does not fit the area's live ledger rows (`details.reason: " +
        "\"ledger_rows\"`, with `categories`) or its mapped campaigns (`\"campaigns\"`, with `channels`). " +
        businessFinanceAreaProductText,
      ["link_not_in_company", z.object({ code: z.literal("link_not_in_company"), field: z.enum(["projectId", "departmentId"]) })],
      [
        "area_channel_mismatch",
        z.object({
          code: z.literal("area_channel_mismatch"),
          reason: z.enum(["ledger_rows", "campaigns"]),
          categories: z.array(z.string()).optional(),
          channels: z.array(z.string()).optional(),
        }),
      ],
      businessFinanceAreaProductRequired,
    ),
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/areas/{areaId}/archive",
  tags: ["business-finance"],
  summary: "Archive a marketing area",
  description:
    "Company owners only; works while the module is off. Refused while a budget request or overrun card of the area or " +
    "of one of its budgets is open (a card that ended but is not settled yet still counts). A budget left `requested` " +
    "with no open card does not block: the next finance read sends it back to a draft. The area leaves Bütçe and keeps " +
    "its rows. Idempotent: an archived area answers 200 with no activity. Activity: `business_finance.area_archived` " +
    "`{ areaId }`.",
  body: businessFinanceEmptyBodySchema,
  responses: {
    200: businessFinanceBody("BusinessArea"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceAreaNotFound,
    409: codedError(
      "Conflict. `area_has_open_request`: a budget request or overrun card of the area is open; answer the card first.",
      ["area_has_open_request"],
    ),
  },
});

registerForkRoute({
  method: "delete",
  path: "/api/companies/{companyId}/business-finance/areas/{areaId}",
  tags: ["business-finance"],
  summary: "Delete an unused draft area",
  description:
    "Company owners only; works while the module is off. Only a `draft` with no ledger row (voided ones included), no " +
    "budget other than drafts, no decision card and no mapped campaign; its budget drafts are deleted with it and its " +
    "key is free again. Archive an area that is in use instead. Activity: `business_finance.area_deleted` " +
    "`{ areaId, key }`.",
  responses: {
    204: { description: "No content: the area and its budget drafts were deleted", headers: businessFinanceNoStoreHeaders },
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceAreaNotFound,
    409: codedError(
      "Conflict. `area_in_use`: the area is not an unused draft (`details.reason`: `not_draft`, `ledger_rows`, " +
        "`budgets`, `decision_links` or `campaigns`).",
      [
        "area_in_use",
        z.object({
          code: z.literal("area_in_use"),
          reason: z.enum(["not_draft", "ledger_rows", "budgets", "decision_links", "campaigns"]),
        }),
      ],
    ),
  },
});

// Ledger and exchange rates (owner only)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/entries",
  tags: ["business-finance"],
  summary: "List the ledger entries (Kayıtlar) or export them as CSV",
  description:
    "Company owners only; works while the module is off. A month (default: the current month of the finance time " +
    `zone, the whole calendar month) or a \`from\`–\`to\` range of at most ${BUSINESS_ENTRIES_MAX_RANGE_DAYS} days, with ` +
    "filters; newest day first, paged with the opaque `nextCursor` (`limit` 1–100, default 50), and `totals` over the " +
    "whole filter. Paperclip's AI and agent cost appears as virtual daily rows read from cost_events (`virtual: true`, " +
    "up to yesterday in the finance time zone), never stored. `format=csv` answers `text/csv` with " +
    "`Content-Disposition` (`finans-kayitlar-<month>.csv`), at most 50,000 rows (`X-Paperclip-Truncated: true` when " +
    "cut; cursor and limit ignored), text a spreadsheet would read as a formula starting with an apostrophe. The JSON " +
    "listing is read-only; each CSV export writes `business_finance.entries_exported` `{ month, rowCount, truncated, " +
    "filters }`. Invoice asset ids appear only in these owner-only responses.",
  query: businessEntriesQuerySchema,
  responses: {
    200: {
      description: "Success: `BusinessEntriesResponse`, or with `format=csv` the export as `text/csv; charset=utf-8`",
      content: {
        "application/json": { schema: z.record(z.string(), z.unknown()) },
        "text/csv": { schema: z.string() },
      },
      headers: {
        ...businessFinanceNoStoreHeaders,
        "Content-Disposition": {
          description: "CSV only: `attachment; filename=\"finans-kayitlar-<month>.csv\"` (`<from>_<to>` for a range)",
          schema: { type: "string" },
        },
        "X-Paperclip-Truncated": {
          description: "CSV only: `true` when the export stopped at its row limit",
          schema: { type: "string", enum: ["true"] },
        },
      },
    },
    400: codedError(
      "Bad request. `invalid_query`: a malformed filter, both `month` and a range, a range longer than " +
        `${BUSINESS_ENTRIES_MAX_RANGE_DAYS} days, or a bad cursor.`,
      ["invalid_query"],
    ),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/entries/{entryId}",
  tags: ["business-finance"],
  summary: "Read one ledger entry with its history and links",
  description:
    "Company owners only; works while the module is off. The entry view plus `history` (oldest first), " +
    "`replacementChain` (oldest first, the entry included; empty without a chain) and `links` (`areaBudget`: the " +
    "area's plan and spend that month, or null; `pnlLine`: the P&L line of the category with the month's total). " +
    "Read-only.",
  responses: {
    200: businessFinanceBody("BusinessLedgerEntryDetail"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound("a malformed or unknown company or entry id, an entry of another company, or a virtual AI-cost row."),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/entries",
  tags: ["business-finance"],
  summary: "Add a manual expense or income entry",
  description:
    "Company owners only; works while the module is off. Manual categories of the given direction; marketing " +
    "categories need an area whose channel takes the category, other categories refuse one; a recurring row needs a " +
    "vendor; an invoice must be a PDF, JPEG or PNG asset of the company. The amount keeps its currency and is priced in " +
    "USD with the day's rate, else the last known rate (marked estimated). A product left out is the area's product. A " +
    "day in a closed month needs `adjustsMonth` naming that month and is booked on the first day of the first open " +
    "month as a prior-period adjustment. The write holds the company's month lock (shared), so the day's month cannot " +
    "close between the check and the insert. A day a connected AdMob source owns (`in_app_ads` of its product) or a " +
    "DigitalOcean source owns (`servers` of its replaced recurring key) answers 409 `source_covers_entry`; correct a " +
    "source's row with a void and a replacement. Activity: `business_finance.entry_created` `{ entryId, direction, " +
    "category, day, recurring }`.",
  body: businessEntryCreateSchema,
  responses: {
    201: businessFinanceBody("BusinessLedgerEntryView", "Created"),
    400: businessFinanceEntryBadRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound("a malformed or unknown company id, or an unknown area, product, campaign or invoice (`details.field`)."),
    409: codedError(
      "Conflict. `area_archived`: the area is archived. `month_closed`: the day's month is closed and `adjustsMonth` " +
        "does not name it. `source_covers_entry`: a connected AdMob or DigitalOcean source owns this money on that day " +
        "(`details: { sourceId, service, from }`).",
      ["area_archived"],
      ["month_closed"],
      ["source_covers_entry"],
    ),
    422: businessFinanceEntryUnprocessable,
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/entries/{entryId}/void",
  tags: ["business-finance"],
  summary: "Void a ledger entry, optionally with a replacement",
  description:
    "Company owners only; works while the module is off. One transaction voids the row (source rows too) with " +
    "`reason` and inserts the optional `replacement`, which takes the links it leaves out from the voided row and may " +
    "keep the voided row's category even when it is not a manual one. A row of a closed month is refused (409 " +
    "`month_closed`); the void holds the company's month lock (shared), so the row's month cannot close between the " +
    "check and the void. Answers `{ voided, replacement }`. Activity: `business_finance.entry_voided` `{ entryId, " +
    "replacementId }`.",
  body: businessEntryVoidSchema,
  responses: {
    200: businessFinanceBody("BusinessEntryVoidResult"),
    400: businessFinanceEntryBadRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound(
      "a malformed or unknown company or entry id, an entry of another company, or an unknown link of the replacement " +
        "(`details.field`).",
    ),
    409: codedError(
      "Conflict. `entry_already_voided`: the entry was voided before. `month_closed`: the entry's month is closed. " +
        "`area_archived`: the replacement names another area that is archived. `source_covers_entry`: the replacement " +
        "is new money on a day a connected AdMob or DigitalOcean source owns (it does not correct that source's own row; " +
        "`details: { sourceId, service, from }`).",
      ["entry_already_voided"],
      ["month_closed"],
      ["area_archived"],
      ["source_covers_entry"],
    ),
    422: businessFinanceEntryUnprocessable,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/fx-rates",
  tags: ["business-finance"],
  summary: "List the typed exchange rates",
  description:
    "Company owners only; works while the module is off. The rates the owner typed (USD per unit, one per currency and " +
    "day), newest day first, then by currency, at most 1,000; filters `currency`, `from` and `to`. Read-only.",
  query: businessFxRatesQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessFxRatesResponse"),
    400: codedError("Bad request. `invalid_query`: a malformed filter, or `from` after `to`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/fx-rates",
  tags: ["business-finance"],
  summary: "Save exchange rates and reprice the entries they cover",
  description:
    "Company owners only; works while the module is off. 1–400 rates, one per currency and day (not USD; above 0, at " +
    "most 12 decimals). Only new or changed rates are stored (`saved`); in the same transaction every non-voided entry " +
    "of that currency from the first changed day whose applicable rate changed is repriced (`recomputedEntries`). " +
    "Phase 3: a closed month's rows stay as they are; each one the new rates would reprice gets a USD prior-period " +
    "adjustment in the first open month instead (`adjustedEntries`, sent only when above 0; these count toward the " +
    "repricing limit). The save holds the company's month lock (shared), so no month closes during it. Activity: " +
    "`business_finance.fx_rates_set` `{ count, currencies, from, to, recomputedEntries }` (plus `adjustedEntries` when " +
    "above 0), only when a rate changed.",
  body: businessFxRatesSetSchema,
  responses: {
    200: businessFinanceBody("BusinessFxRatesSetResult"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
    422: codedError(
      "Unprocessable. `fx_recompute_too_large`: more entries to reprice than one save may change (`details.limit`); no " +
        "rate is stored.",
      ["fx_recompute_too_large", z.object({ code: z.literal("fx_recompute_too_large"), limit: z.number().int() })],
    ),
  },
});

// Budgets

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/budgets",
  tags: ["business-finance"],
  summary: "Read the month's marketing budgets (Bütçe)",
  description:
    "Company owners, deciders of the room that decides marketing and authorized agents; non-owners only while the " +
    `module is on. ${businessFinanceSettlesCards} Then \`month\` (default: the current month of the finance time zone) ` +
    "from the loader that `GET /access` and the summary use: each live area, and an archived one that spent that " +
    "month, with its plan, spend, pace, forecast, children (ad campaigns, Paperclip campaigns, other entries), next " +
    "month's draft, request and approval, open cards of any month (each with its own month) and deciders; the totals " +
    "and the ad spend without an area. Phase 2 adds `history`: the area budgets a budget request card asked for " +
    "(approved, or superseded since) in `month` and the 11 months before it, newest first, at most 50, each with the " +
    "area's actual spend, new paid subscribers and 60-day ratio (null until the result is final on `finalOn`) and its " +
    "result against the request's expected targets; `historySummary` counts the settled results. The ad campaign and " +
    "Paperclip campaign children carry their `verdict` by Getiri's rule (`early` until the value at `verdictDays` " +
    "exists). No " +
    `vendor or note appears. ${businessFinanceProjectNamesNote} Read-only apart from settling ended cards.`,
  query: businessMonthQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessBudgetsView"),
    400: businessFinanceMonthInvalid,
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/budgets/areas/{areaId}/months/{month}",
  tags: ["business-finance"],
  summary: "Approve an area's budget for a month directly",
  description:
    "Company owners only; works while the module is off. The current month or a later one. Settles ended cards first " +
    "(an expired request card no longer blocks), then writes the approved budget: it supersedes the month's approved " +
    "budget (`previousBudgetId`), and a draft area becomes `active`. The same amount with the same or no note returns " +
    "the stored budget with no activity; drafts stay as they are. The `note` is stored as the budget's reason. A " +
    "marketing budget never stops anything. Activity: `business_finance.budget_set` `{ budgetId, areaId, month, " +
    "previousBudgetId }`.",
  body: businessBudgetSetSchema,
  responses: {
    200: businessFinanceBody("BusinessBudgetView"),
    400: codedError(
      "Bad request. `invalid_query`: the path's month is not YYYY-MM. A body that fails validation answers 400 without a code.",
      ["invalid_query"],
    ),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: businessFinanceAreaNotFound,
    409: codedError(
      "Conflict. `area_archived`: the area is archived. `budget_request_open`: a budget request card of this area and " +
        "month is open; answer the card instead.",
      ["area_archived"],
      ["budget_request_open"],
    ),
    422: codedError("Unprocessable. `budget_month_past`: only the current or a later month is approved.", ["budget_month_past"]),
  },
});

// Fork (finance, phase-2 integration, 2026-11-29): a Paperclip campaign's own budget (§6.4), one for the whole campaign.
registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/budgets/campaigns/{roadmapItemId}",
  tags: ["business-finance"],
  summary: "Approve a Paperclip campaign's own budget directly",
  description:
    "Company owners only; works while the module is off. A live roadmap item of kind `campaign` (no month: one " +
    "budget for the whole campaign, which pays for its preparation; manual entries and agent cost count against it, " +
    "the linked ad campaigns' spend stays in their area's budget). Settles ended cards first (an expired request card " +
    "no longer blocks), then writes the approved budget: it supersedes the campaign's approved budget " +
    "(`previousBudgetId`). `targetRatio` sets (null clears) the campaign's own target on the new budget and its drafts; " +
    "left out, the current target stays. The same amount, target and note (or no note) return the stored budget with no " +
    "activity; drafts stay as they are. The `note` is stored as the budget's reason. A marketing budget never stops " +
    "anything. Activity: `business_finance.budget_set` `{ budgetId, roadmapItemId, previousBudgetId }`.",
  body: businessCampaignBudgetSetSchema,
  responses: {
    200: businessFinanceBody("BusinessBudgetView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound(
      "a malformed or unknown company or item id, an item of another company, an item that is not a campaign, or an " +
        "archived campaign.",
    ),
    409: codedError(
      "Conflict. `budget_request_open`: a budget request card of this campaign is open; answer the card instead.",
      ["budget_request_open"],
    ),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/budget-drafts",
  tags: ["business-finance"],
  summary: "Save a budget draft",
  description:
    "Company owners, deciders of the room that decides marketing and authorized agents (no run needed); non-owners " +
    "only while the module is on. Exactly one subject: an area with `month` (the current month or a later one), or a " +
    "Paperclip campaign (`roadmapItemId`, a live campaign item; a new campaign draft takes the campaign's target, and " +
    "a person may send it as a budget request with `fromDraftId`). One draft per subject: the body " +
    "replaces its amount, reason and expected figures and the caller becomes the drafter; the same draft again writes " +
    "no activity. A draft never opens a card. An agent's reason may hold no number character of any script. Activity: " +
    "`business_finance.budget_draft_saved` `{ budgetId, areaId, roadmapItemId, month, byAgent }`.",
  body: businessBudgetDraftSchema,
  responses: {
    200: businessFinanceBody("BusinessBudgetView"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkNotFound(
      "a malformed or unknown company id, an unknown area, or a campaign item that is missing, archived or not a campaign.",
    ),
    409: codedError(
      "Conflict. `business_finance_disabled`: the module is off (non-owners). `area_archived`: the area is archived.",
      ["business_finance_disabled"],
      ["area_archived"],
    ),
    422: codedError(
      "Unprocessable. `reason_has_numbers`: an agent's reason holds a number; the server adds every figure. " +
        "`budget_month_past`: an area draft for a past month. `link_not_in_company`: the area or campaign item belongs " +
        "to another company.",
      ["reason_has_numbers"],
      ["budget_month_past"],
      ["link_not_in_company"],
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/budgets/copy-month",
  tags: ["business-finance"],
  summary: "Copy a month's area plans into drafts for another month",
  description:
    "Company owners, deciders of the room that decides marketing and authorized agents; non-owners only while the " +
    "module is on. A draft for each live area with a plan in effect in `fromMonth` (carry-over included) and no " +
    "draft, request or approval in `toMonth`, of that plan's amount (`previousBudgetId` names it). `toMonth` is the " +
    "current month or a later one and differs from `fromMonth`. Answers `{ created }`. Activity: " +
    "`business_finance.budgets_copied` `{ fromMonth, toMonth, created }`, only when a draft was created.",
  body: businessBudgetCopyMonthSchema,
  responses: {
    200: businessFinanceBody("BusinessBudgetsCopyResult"),
    400: r.badRequest,
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
    422: codedError("Unprocessable. `budget_month_past`: `toMonth` is before the current month.", ["budget_month_past"]),
  },
});

// Decision cards (§10): each opens a routed confirmation on its own unassigned host task, decided by the company's
// active owners, in one transaction with the budget row (requests) and the decision link.

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/budget-requests",
  tags: ["business-finance"],
  summary: "Ask the owners for an area or a campaign budget (budget card)",
  description:
    "Company owners and deciders of the room that decides marketing; agents get 403 (they save drafts). Non-owners " +
    "only while the module is on. Opens a card for the company's active owners (category `budget`, never room routing) " +
    "with the request's evidence; the budget row becomes `requested` (`fromDraftId` turns that draft into the request " +
    "and, when `expected` is left out, keeps the draft's expected targets; `expected: {}` drops them). An area budget " +
    "names the current month or a later one. A Paperclip campaign's own budget (`roadmapItemId`, a live campaign item, " +
    "no month and no `campaignIds`) freezes the campaign's money (cost so far, budget use, revenue, ratio, verdict) as " +
    "`evidence.campaign`; the host task's title names the product, never the campaign, and an approval supersedes the " +
    "campaign's approved budget. Answers 201 `{ budget, link, issue }`. Activity: `business_finance.budget_requested` " +
    "`{ budgetId, linkId, areaId, roadmapItemId, month, campaignCount }`, with the card's `issue.created`, " +
    "`issue.thread_interaction_created` and `decision.routed`. " +
    `${businessFinanceSettlesCards} So an open card that refuses the request is visible to the people who decide it.`,
  body: businessBudgetRequestSchema,
  responses: {
    201: businessFinanceBody("BusinessBudgetRequestCreated", "Created"),
    400: r.badRequest,
    401: r.unauthorized,
    403: codedError(
      "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
        "`business_finance_agent_forbidden`: agents never open budget cards. `business_finance_forbidden`: the caller " +
        "is neither a company owner nor a marketing decider.",
      ["business_finance_agent_forbidden"],
      ["business_finance_forbidden"],
    ),
    404: forkNotFound(
      "a malformed or unknown company id, an unknown area, a campaign item that is unknown, another company's, archived " +
        "or not a campaign, or a `fromDraftId` that is not a draft of that area and month (or of that campaign).",
    ),
    409: codedError(
      "Conflict. `business_finance_disabled`: the module is off (non-owners). `budget_request_open`: a request card of " +
        "this area and month (or of this campaign) is open. `area_archived`: the area is archived.",
      ["business_finance_disabled"],
      ["budget_request_open"],
      ["area_archived"],
    ),
    422: codedError(
      "Unprocessable. `budget_month_past`: a past month. `campaign_not_in_area`: a named campaign is not one of the " +
        "area's. `decision_card_invalid`: the card does not follow the decision card rules.",
      ["budget_month_past"],
      ["campaign_not_in_area"],
      ["decision_card_invalid"],
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/budget-overruns",
  tags: ["business-finance"],
  summary: "Open an overrun card for an area this month",
  description:
    "Company owners, or an authorized agent inside a run; other people get 403 `business_finance_owner_required`, " +
    "other agents 403 `business_finance_forbidden`. Non-owners only while the module is on. The current month only, " +
    "while the area's month-end forecast passes its plan, computed by the loader `GET /budgets` uses. The card freezes " +
    "the plan, spend, forecast, the amount over (rounded up to whole dollars) and the new ceiling, and asks the " +
    "company's active owners (category `budget`). " +
    "Answers 201 `{ link, issue }`. Activity: `business_finance.overrun_card_opened` `{ linkId, areaId, month }`. " +
    `${businessFinanceSettlesCards} So an open card that refuses this one is visible to the people who decide it.`,
  body: businessBudgetOverrunSchema,
  responses: {
    201: businessFinanceBody("BusinessCardOpenedResult", "Created"),
    400: r.badRequest,
    401: codedError("Unauthorized. `agent_run_required`: an agent without a run; cards are opened inside a run.", ["agent_run_required"]),
    403: codedError(
      "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
        "`business_finance_owner_required`: a person who is not a company owner. `business_finance_forbidden`: an " +
        `agent that is not authorized. ${businessFinanceCardRunForbidden}`,
      ["business_finance_owner_required"],
      ["business_finance_forbidden"],
      ["agent_run_cancelled"],
      ["case_handoff_run_yielded"],
    ),
    404: forkNotFound("a malformed or unknown company id, or an unknown area."),
    409: codedError(
      "Conflict. `business_finance_disabled`: the module is off (non-owners). `overrun_cards_off`: overrun cards are " +
        "switched off in the settings. `area_archived`: the area is archived. `no_overrun`: not the current month, or " +
        "the forecast does not pass the plan. `overrun_card_exists`: the area has an overrun card for this month.",
      ["business_finance_disabled"],
      ["overrun_cards_off"],
      ["area_archived"],
      ["no_overrun"],
      ["overrun_card_exists"],
    ),
    422: codedError("Unprocessable. `decision_card_invalid`: the card does not follow the decision card rules.", ["decision_card_invalid"]),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/connection-requests",
  tags: ["business-finance"],
  summary: "Ask the owners to connect a data source (connection card)",
  description:
    "An authorized agent, or the bound device agent of that service and product's source, inside a run; since " +
    "2026-11-30 also a marketing decider (a person who decides the room that decides marketing). Owners connect a " +
    "source themselves on Kaynaklar; owners, other people and task-scoped or skill-test keys get 403 " +
    "`business_finance_forbidden`. Only while the module is on. An agent names `projectId` and its reason may hold no " +
    "number character of any script; a marketing decider may leave the product out (a request for the company: the " +
    "owner picks the product when adding the source) and writes a note in their own words. One open request per " +
    "service and product (a request without a product is its own). The card asks the company's active owners " +
    "(category `access_security`) and names who asked, the data, the connection flow (key entry or device setup), the " +
    "device and the source's page; an approval creates the source when a named product has none and the service needs " +
    "nothing more (not AppsFlyer, whose app id the owner types). Answers 201 `{ link, issue }`. " +
    "Activity: `business_finance.connection_requested` `{ linkId, service, projectId }` (`projectId` null for a " +
    `request without a product). ${businessFinanceSettlesCards} So an open card that refuses this one is visible to ` +
    "the people who decide it.",
  body: businessConnectionAskSchema,
  responses: {
    201: businessFinanceBody("BusinessCardOpenedResult", "Created"),
    400: r.badRequest,
    401: codedError("Unauthorized. `agent_run_required`: an agent without a run; cards are opened inside a run.", ["agent_run_required"]),
    403: codedError(
      "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
        "`business_finance_forbidden`: a person who is not a marketing decider (owners connect the source themselves), " +
        "a scoped key, or an agent that is neither authorized nor the source's bound device agent. " +
        businessFinanceCardRunForbidden,
      ["business_finance_forbidden"],
      ["agent_run_cancelled"],
      ["case_handoff_run_yielded"],
    ),
    404: forkNotFound("a malformed or unknown company id, or an unknown product."),
    409: codedError(
      "Conflict. `business_finance_disabled`: the module is off. `connection_request_open`: a request for this service " +
        "and product is open (`details.linkId`). `source_already_connected`: the named product's source is connected.",
      ["business_finance_disabled"],
      ["connection_request_open"],
      ["source_already_connected"],
    ),
    422: codedError(
      "Unprocessable. `service_not_available`: the service cannot be connected in this phase. `reason_has_numbers`: an " +
        "agent's reason holds a number. `link_not_in_company`: the product belongs to another company. " +
        "`decision_card_invalid`: the card does not follow the decision card rules.",
      ["service_not_available"],
      ["reason_has_numbers"],
      ["link_not_in_company"],
      ["decision_card_invalid"],
    ),
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/decision-links/{interactionId}",
  tags: ["business-finance"],
  summary: "Read the money block of a finance card",
  description:
    "Company owners (every card) and marketing deciders named among the card's deciders; agents, other members and " +
    "non-owners while the module is off get 404, so the Decision Center shows no block. " +
    `${businessFinanceSettlesCards} Then the link's numbers: a ` +
    "budget request's evidence (from phase 2 each named campaign's 7/30/60-day ratios, payback, paid subscribers and " +
    "cost per subscriber; a Paperclip campaign's own request names the campaign in `areaName` and adds its frozen " +
    "money as `campaign`) and earlier requests with their actual results, an overrun's frozen numbers, a stop card's " +
    "frozen numbers (`stop`: the verdict and its age, the ratios against the target, payback, the spend, paid " +
    "subscribers, cost per subscriber and the profitable campaigns of the same product; once answered `answer` `stop` " +
    "or `keep`, and after a \"Devam et\" `reopenAfter`, when a new card may open), or a connection's service, product, " +
    "permission, device and flow path. No figure comes from an agent and no secret is included. Read-only apart from " +
    "settling ended cards.",
  responses: {
    200: businessFinanceBody("BusinessDecisionMoneyBlock"),
    401: r.unauthorized,
    403: because(r.forbidden, "a caller outside the company (company access)"),
    404: forkNotFound(
      "a malformed or unknown company or interaction id, a card without a finance link or of another company, or a " +
        "caller who may not read the card's money.",
    ),
  },
});

// Summaries (owner only)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/summary",
  tags: ["business-finance"],
  summary: "Read the company's month summary (Genel bakış)",
  description:
    `Company owners only; works while the module is off. ${businessFinanceSettlesCards} Then \`month\` (default: the ` +
    "current month of the finance time zone) in one read-only snapshot: the P&L up to yesterday in the finance time " +
    "zone (AI and agent cost read from cost_events, the same days as the ledger's virtual rows), `certainty` " +
    "(`estimated` until the month is closed), the same-days comparison with the previous month, products, shared " +
    "lines, subscriber movement, the total picture, six months, freshness per source (each row with the source's " +
    "`mode`; a manual source also lists in `reminders` the vendors of its recurring invoices not entered in the month) " +
    "and the attention list (each item a `kind` with `params` for the screen's own wording, Turkish `title` and " +
    "`detail` as a fallback, and a company-relative `link`). Phase 2 adds `stop_card` items (every open stop card, " +
    "linking the campaign's Getiri row with the card's `interactionId`, and for the current month every losing ad " +
    "campaign that may get a card and has none) and `unmapped_spend` (ad spend without an area, linking the mapping " +
    "list on Getiri). No activity row.",
  query: businessMonthQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessFinanceSummary"),
    400: businessFinanceMonthInvalid,
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/me/business-finance/summary",
  tags: ["business-finance"],
  summary: "Read the finance summary of every company I own",
  description:
    "A signed-in board user or the implicit local board. Every live company where the caller is an active owner (at " +
    "most 50, by name), each read with that company's own owner check; a company whose check refuses the caller is " +
    "left out, and a person who owns no company gets an empty list. A company with the module off carries no figures, " +
    "only its name, prefix, `enabled: false` and `comparison: null`; the others carry the month's P&L, marketing " +
    "totals, waiting money decisions, data health, six months' profit and the same-days comparison, and (phase 2) " +
    "Getiri's month summary by its own rules: `adReturn30` and `verdictCounts`. Read-only: no card " +
    "is settled and no activity row is written.",
  query: businessMonthQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessFinanceCompaniesSummary"),
    400: businessFinanceMonthInvalid,
    401: r.unauthorized,
    403: codedError(
      "Forbidden. `business_finance_agent_forbidden`: agents never read the all-companies summary. " +
        "`business_finance_forbidden`: a board credential that names no user.",
      ["business_finance_agent_forbidden"],
      ["business_finance_forbidden"],
    ),
  },
});

// ─── Fork (finance): phase 2 — returns, campaign mapping, stop cards and campaign money ─────────────────────────────
//
// routes/business-finance-returns.ts (§6.4, §4.4–§4.7), business-finance-campaigns.ts (§6.4), business-finance-stops.ts
// (§6.4, §10.4) and business-finance-campaign-money.ts (§4.9, §6.4). No route here is owner-only, so none is in
// BOARD_ONLY_OPERATIONS: the reads and the stop card are open to authorized agents, and the writes for owners and
// marketing deciders refuse agents at run time (403 `business_finance_agent_forbidden`). Non-owners use them only while
// the module is on. Every response, refusals included, is `Cache-Control: no-store` with amounts as canonical cents
// strings; agents read the numbers and never carry one (H2); no activity row carries an amount, a campaign name or a
// screen label.

const businessFinanceReturnReaders =
  "Company owners, deciders of the room that decides marketing and authorized agents (a listed agent's low-trust run " +
  "reads as role `none` and is refused); non-owners only while the module is on.";
const businessFinanceMarketingWriters =
  "Company owners and deciders of the room that decides marketing; agents get 403. Non-owners only while the module " +
  "is on.";
const businessFinanceMarketingWriterForbidden = codedError(
  "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
    "`business_finance_agent_forbidden`: agents never use this route. `business_finance_forbidden`: the caller is " +
    "neither a company owner nor a decider of the room that decides marketing.",
  ["business_finance_agent_forbidden"],
  ["business_finance_forbidden"],
);
const businessFinancePhase2Settles =
  "Settles the company's ended finance cards first (§10.6, written as the system actor `business-finance-decisions`), " +
  "so a stop card that ended unanswered shows as ended, and lets the deciders of an open card on a private product " +
  "read its host task (`issue_access_grant.created`).";
const businessFinanceReturnsProductNames =
  "For a caller who is not an owner, the name of a product the caller may not read in the company is left out as " +
  "`name: null`; owners see every name.";

// Returns (Getiri)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/returns",
  tags: ["business-finance"],
  summary: "Read the month's campaign returns (Getiri)",
  description:
    `${businessFinanceReturnReaders} ${businessFinancePhase2Settles} Then \`month\` (default: the current month of the ` +
    "finance time zone): the ad campaigns with ad spend on the month's complete days or an open stop card, the " +
    "Paperclip campaigns whose days meet the month with cost or revenue, and the areas measured by their product's total " +
    "with spend in the month (`kind` `ad_campaign`, `paperclip_campaign`, `non_ad`), each with spend, paid subscribers, " +
    "the 7/30/60-day ratios, payback, the verdict (`early` while the campaign is younger than `rule.earlyAgeDays` days, " +
    "has spent less than `rule.earlySpendMinCents` or has no value at `rule.verdictDays` days yet; then `profitable`, " +
    "`borderline` or `losing` by the company's thresholds), its stop card (`decision`: the open card, else the newest " +
    "answered one; after a \"Devam et\" `reopenAfter` is when its 14-day wait ends, and once it has ended the row " +
    "carries no decision) and the \"Dikkat\" mark; open " +
    "decisions first, then ad campaigns by spend, then the rest. `projectId` and `areaId` filter the rows and the " +
    "summary; `products`, the total picture (ad against organic, for all products and per product) and the freshness " +
    `of the automatic sources come with them. ${businessFinanceReturnsProductNames} A source of such a product is named ` +
    "by its service only (\"Adapty\"). Read-only apart from settling ended " +
    "cards; no activity row.",
  query: businessReturnsQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessReturnsView"),
    400: codedError("Bad request. `invalid_query`: a malformed `month`, `projectId` or `areaId`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}",
  tags: ["business-finance"],
  summary: "Read one ad campaign's returns, funnel and countries",
  description:
    `${businessFinanceReturnReaders} ${businessFinancePhase2Settles} Then one ad campaign in \`month\`: its Getiri ` +
    "row (with its stop card), the return curve with `incomplete` and payback, the month's funnel (tap, download, " +
    "trial, paid; a step is `weak` against the other campaigns of its channel and `pending` while its count is not " +
    "final), the country table (spend, taps, installs, and paid subscribers where rows carry a country; the " +
    "per-country 60-day ratio and verdict stay null), its area and Paperclip campaign links, the freshness of its spend " +
    "source and its product's Adapty sources, and the linked Paperclip campaign's money. Fork (campaign panel, " +
    "2026-12-03): also the campaign's facts (`campaign`: channel id and status, countries, first and last seen days, " +
    "`startDay`), the install days the curve counts (`window`: the last 120 days, from `startDay` when younger, or " +
    "`from`/`to`) and the window's days (`daily`: spend, taps, installs); each curve point names its first and last " +
    "counted install day. Read-only apart from settling ended cards; no activity row.",
  query: businessReturnDetailDocQuery,
  responses: {
    200: businessFinanceBody("BusinessReturnDetail"),
    400: codedError(
      "Bad request. `invalid_query`: a malformed `month`, `from` or `to`, only one of `from` and `to`, `from` after `to`, " +
        "or more than 366 days.",
      ["invalid_query"],
    ),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkNotFound("a malformed or unknown company or campaign id, another company's campaign, or an Adapty screen."),
    409: businessFinanceDisabledForReaders,
  },
});

// Fork (finance campaign panel and chat, 2026-12-03)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/returns/campaigns/{campaignId}/keywords",
  tags: ["business-finance"],
  summary: "Read one ad campaign's Apple Ads keywords",
  description:
    `${businessFinanceReturnReaders} The campaign's keywords over the install days of \`from\`/\`to\` (default: the ` +
    "last 30 complete days), by spend: spend in the report's currency (`currencies`), impressions, taps, installs, cost " +
    "per install, conversion (installs ÷ taps), the share of the window's keyword spend, the ad group and the " +
    "countries. `lastDay` is null until the app's device kit sends keywords. Read-only; no activity row.",
  query: businessReturnDetailDocQuery,
  responses: {
    200: businessFinanceBody("BusinessCampaignKeywordsView"),
    400: codedError("Bad request. `invalid_query`: a malformed window, only one of `from` and `to`, or more than 366 days.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkNotFound("a malformed or unknown company or campaign id, another company's campaign, or an Adapty screen."),
    409: businessFinanceDisabledForReaders,
  },
});

for (const method of ["get", "post"] as const) {
  registerForkRoute({
    method,
    path: "/api/companies/{companyId}/business-finance/campaigns/{campaignId}/chat",
    tags: ["business-finance"],
    summary: method === "get" ? "Read my conversation about an ad campaign" : "Open my conversation about an ad campaign",
    description:
      "Company owners and the deciders of the room that decides marketing; agents get 403 " +
      "`business_finance_agent_forbidden`, other members 403 `business_finance_forbidden`, non-owners 409 while the module " +
      "is off. The caller's Agent Chat conversation with the campaign agent (the agent chosen in Ayarlar, else the lead " +
      "of the room that decides marketing) about one ad campaign: topic `business_campaign:<id>`, beside the general chat " +
      "with the same agent. " +
      (method === "get"
        ? "Read-only: `issue` is null until the conversation is opened."
        : "Opens the conversation when missing (logged as `issue.conversation_opened`); messages go through `POST /api/issues/{id}/comments`.") +
      " `blocked` says why the agent cannot answer now: `no_agent`, `chat_disabled`, `agent_paused` or `agent_not_ready`.",
    responses: {
      200: businessFinanceBody("BusinessCampaignChatView"),
      401: r.unauthorized,
      403: codedError(
        "Forbidden. `business_finance_agent_forbidden`: agents never open a campaign chat. `business_finance_forbidden`: the " +
          "caller is neither a company owner nor a decider of the room that decides marketing.",
        ["business_finance_agent_forbidden"],
        ["business_finance_forbidden"],
      ),
      404: forkNotFound("a malformed or unknown company or campaign id, another company's campaign, or an Adapty screen."),
      409: businessFinanceDisabledForReaders,
    },
  });
}

// Campaign mapping (owners and marketing deciders)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/campaigns",
  tags: ["business-finance"],
  summary: "List the ad campaigns with their mapping",
  description:
    `${businessFinanceMarketingWriters} The company's ad campaigns (Adapty screens are left out): the area mapping ` +
    "(`areaId`), the area their spend lands in (`resolvedAreaId`: the mapping, else the single live area of the " +
    "campaign's channel and product, else null), the linked Paperclip campaign, the \"Dikkat\" mark, the attribution " +
    "key, the countries and this finance month's spend (day 1 to yesterday); by that spend, then name. `sourceId` keeps " +
    "one source's campaigns (an unknown or another company's source gives an empty list); `unmapped=true` keeps those " +
    "no area counts. Read-only.",
  query: businessCampaignsQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessCampaignsResponse"),
    400: codedError("Bad request. `invalid_query`: a malformed `sourceId`, or `unmapped` other than `true`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceMarketingWriterForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

registerForkRoute({
  method: "patch",
  path: "/api/companies/{companyId}/business-finance/campaigns/{campaignId}",
  tags: ["business-finance"],
  summary: "Map an ad campaign to an area or a Paperclip campaign",
  description:
    `${businessFinanceMarketingWriters} Every field is optional. \`areaId\`: a live area of the campaign's own channel ` +
    "and product (null sends it back to its default area); the campaign's non-voided ad spend in months that are not " +
    "closed moves with it, under the company's month lock (shared), so no month closes during the move. " +
    "`roadmapItemId`: a live Paperclip campaign item of the company, or null. `brandSearch`: the " +
    "\"Dikkat\" mark (the campaign collects people who search the app's name). `attributionKey`: owners only, the " +
    "Adapty value whose cohort and funnel rows the campaign gets (null: the external id); a value the Adapty pull " +
    "cannot read is refused (422 `attribution_key_invalid`). In the same transaction the " +
    "returns rows that carry the campaign's value and no campaign join it; after a key change the rows of the old value " +
    "leave it (they stay unlinked for a campaign that takes that value later), so no day counts twice, and the next " +
    "pull reads the campaign's days again. A body that changes no field writes no row. Answers the campaign as " +
    "`GET /campaigns` lists it. Activity: `business_finance.campaign_mapped` `{ campaignId, changed, movedEntries?, " +
    "relinkedRows? }` (field names and row counts only).",
  body: businessCampaignUpdateSchema,
  responses: {
    200: businessFinanceBody("BusinessCampaignListItem"),
    400: r.badRequest,
    401: r.unauthorized,
    403: codedError(
      "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
        "`business_finance_agent_forbidden`: agents never map campaigns. `business_finance_forbidden`: the caller is " +
        "neither a company owner nor a decider of the room that decides marketing. `business_finance_owner_required`: " +
        "an `attributionKey` from a marketing decider.",
      ["business_finance_agent_forbidden"],
      ["business_finance_forbidden"],
      ["business_finance_owner_required"],
    ),
    404: forkNotFound(
      "a malformed or unknown company or campaign id, another company's campaign or an Adapty screen, an unknown area, " +
        "or a roadmap item that is unknown or not a live campaign.",
    ),
    409: codedError(
      "Conflict. `business_finance_disabled`: the module is off (non-owners). `area_archived`: the area is archived.",
      ["business_finance_disabled"],
      ["area_archived"],
    ),
    422: codedError(
      "Unprocessable. `link_not_in_company`: the area or the roadmap item belongs to another company (`details.field`). " +
        "`area_channel_mismatch`: the area's channel is not the campaign's (`details.channel`, `details.areaChannel`). " +
        "`campaign_not_in_area`: the area belongs to another product. `attribution_key_invalid`: a new `attributionKey` " +
        "the Adapty pull cannot read (`details.reason` `pattern`: more than 64 characters or a character other than " +
        "letters, digits, `.`, `_`, `:` and `-`; `test_campaign`: Apple's test campaign id); nothing is changed or unlinked.",
      ["link_not_in_company", z.object({ code: z.literal("link_not_in_company"), field: z.enum(["areaId", "roadmapItemId"]) })],
      [
        "area_channel_mismatch",
        z.object({
          code: z.literal("area_channel_mismatch"),
          field: z.literal("areaId"),
          reason: z.literal("channel"),
          channel: z.string(),
          areaChannel: z.string(),
        }),
      ],
      ["campaign_not_in_area", z.object({ code: z.literal("campaign_not_in_area"), field: z.literal("areaId"), reason: z.literal("product") })],
      [
        "attribution_key_invalid",
        z.object({ code: z.literal("attribution_key_invalid"), field: z.literal("attributionKey"), reason: z.enum(["pattern", "test_campaign"]) }),
      ],
    ),
  },
});

// Stop or continue (§10.4)

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/campaign-stops",
  tags: ["business-finance"],
  summary: "Open a stop-or-continue card for a losing ad campaign",
  description:
    "Company owners and deciders of the room that decides marketing, or an authorized agent inside a run; other people " +
    "and agents get 403 `business_finance_forbidden`. Non-owners only while the module is on. The body names an ad " +
    "campaign only (ids only: the server computes every number). Settles ended cards first, so a card that ended " +
    "unanswered never blocks a new one. The campaign's verdict must be `losing`; one open card per campaign, and none " +
    "for 14 days after a \"Devam et\" answer. The card freezes the campaign's numbers by the Getiri rules (ratios, " +
    "verdict, payback, spend, paid subscribers, cost per subscriber and the profitable campaigns of the same product) " +
    "and asks the deciders of the room that decides marketing, the people with marketing-decider access (the owners " +
    "when no room decides it or the room has no decider; an area's own room is not used; category `marketing`); its " +
    "host task is unassigned and its title names no campaign. On a private product the host task stays private and its " +
    "deciders and the active owners get a read grant on it, so they see the card. Answers 201 `{ link, issue }`. " +
    "Activity: `business_finance.stop_card_opened` `{ linkId, campaignId }`, with the card's `issue.created`, " +
    "`issue.thread_interaction_created` and `decision.routed` (and `issue_access_grant.created` per grant).",
  body: businessCampaignStopSchema,
  responses: {
    201: businessFinanceBody("BusinessCardOpenedResult", "Created"),
    400: r.badRequest,
    401: codedError("Unauthorized. `agent_run_required`: an agent without a run; cards are opened inside a run.", ["agent_run_required"]),
    403: codedError(
      "Forbidden: a caller outside the company, or a viewer's write (company access, no code). " +
        "`business_finance_forbidden`: neither a company owner, nor a marketing decider, nor an authorized agent. " +
        businessFinanceCardRunForbidden,
      ["business_finance_forbidden"],
      ["agent_run_cancelled"],
      ["case_handoff_run_yielded"],
    ),
    404: forkNotFound("a malformed or unknown company id, or a campaign that is unknown, another company's or an Adapty screen."),
    409: codedError(
      "Conflict. `business_finance_disabled`: the module is off (non-owners). `stop_cards_off`: stop cards are switched " +
        "off in the settings. `stop_card_exists`: the campaign has an open stop card (`details.linkId` when known). " +
        "`stop_card_too_soon`: a \"Devam et\" answer holds the campaign until `details.reopenAfter`. `not_losing`: the " +
        "verdict is not `losing` (`details.verdict`).",
      ["business_finance_disabled"],
      ["stop_cards_off"],
      ["stop_card_exists", z.object({ code: z.literal("stop_card_exists"), linkId: z.string().uuid().optional() })],
      [
        "stop_card_too_soon",
        z.object({ code: z.literal("stop_card_too_soon"), linkId: z.string().uuid(), reopenAfter: z.string().datetime() }),
      ],
      ["not_losing", z.object({ code: z.literal("not_losing"), verdict: z.enum(BUSINESS_VERDICTS) })],
    ),
    422: codedError("Unprocessable. `decision_card_invalid`: the card does not follow the decision card rules.", ["decision_card_invalid"]),
  },
});

// Paperclip campaign money (the campaign "Para" tab, §4.9)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/roadmap-items/{roadmapItemId}/money",
  tags: ["business-finance"],
  summary: "Read a Paperclip campaign's money (Para tab)",
  description:
    `${businessFinanceReturnReaders} A roadmap item of kind \`campaign\`, archived ones included. ` +
    `${businessFinancePhase2Settles} Then in one read-only snapshot: the campaign's own budget (approved, else ` +
    "requested, else the latest draft) with its target; next to an approved or requested budget, the campaign's live " +
    "draft (`draft`: its newest draft written after the approval, never the row that only keeps a target, with the " +
    "drafting agent's name; null without one); the cost through yesterday (manual entries booked on it, one " +
    "line per category, area and person with no vendor or note; the agent cost of the tasks linked to it, one line per " +
    "agent; the spend of the ad campaigns linked to it on its days, counted in the total and the verdict but never in " +
    "the budget use); the revenue of its Adapty screens per day (null for a day their sources have not delivered; " +
    "`month` limits only the daily list, at most 92 days), the baseline (the average over the days of the 7 before the " +
    "start that the products' Adapty sources delivered; null without one), payback and the verdict by " +
    "the company's rule; revenue by product, the screens, the open cards and the income basis. For a caller who is not " +
    "an owner, the name of a product the caller may not read is left out (`name: null`); `screenSources` goes to " +
    "people only, never to agents. Read-only apart from settling ended cards; no activity row.",
  query: businessMonthQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessCampaignMoney"),
    400: businessFinanceMonthInvalid,
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkNotFound("a malformed or unknown company or item id, another company's item, or an item that is not a campaign."),
    409: businessFinanceDisabledForReaders,
  },
});

registerForkRouteOptionalBody({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/roadmap-items/{roadmapItemId}/money-settings",
  tags: ["business-finance"],
  summary: "Set a Paperclip campaign's revenue screens and target",
  description:
    `${businessFinanceMarketingWriters} A roadmap item of kind \`campaign\`, archived ones included (so a finished ` +
    "campaign's screen can be freed). `screens` replaces the campaign's Adapty screens: at most 10, each on a live " +
    "Adapty source of this company and named once per source; labels are cleaned like source names; `[]` clears them; " +
    "a removed screen is unlinked, never deleted; a screen another campaign holds is refused; a changed screen (a new " +
    "filter) has its earlier days read again by the next pull. `targetRatio` sets or clears the target on every live " +
    "budget row of the campaign; a campaign without a budget keeps the target until its first budget row takes it " +
    "(the answer then has `budget: null` and the target in `verdict.target`). An empty body " +
    "changes no field. A refusal rolls the whole write back. Settles ended cards first, then answers the campaign's " +
    "money as `GET …/money` does. Activity: `business_finance.campaign_money_settings_updated` `{ roadmapItemId, " +
    "screenCount, changed }` (field names and a count; no label, ratio or Adapty id), only when a field changed.",
  body: businessCampaignMoneySettingsSchema,
  responses: {
    200: businessFinanceBody("BusinessCampaignMoney"),
    400: because(
      r.badRequest,
      "a validation error, or an uncoded refusal with `details.reason`: `screen_in_other_campaign` (another campaign " +
        "holds the screen; `details.roadmapItemId`, `field`, `index`) or `not_a_screen` (the id is an ad campaign of " +
        "that source)",
    ),
    401: r.unauthorized,
    403: businessFinanceMarketingWriterForbidden,
    404: forkNotFound(
      "a malformed or unknown company or item id, another company's item or one that is not a campaign, or an unknown " +
        "source (`details.field: \"screens\"` with `details.index`).",
    ),
    409: businessFinanceDisabledForReaders,
    422: codedError(
      "Unprocessable. `link_not_in_company`: a screen's source is another company's, not an Adapty source, or archived " +
        "(`details.reason`, with `details.index`). `source_name_invalid`: a screen label holds only characters the " +
        "cleaning removes (`details.index`).",
      [
        "link_not_in_company",
        z.object({
          code: z.literal("link_not_in_company"),
          field: z.literal("screens"),
          index: z.number().int(),
          reason: z.enum(["other_company", "not_adapty", "archived"]),
        }),
      ],
      ["source_name_invalid", z.object({ code: z.literal("source_name_invalid"), field: z.literal("screens"), index: z.number().int() })],
    ),
  },
});

// ─── Fork (finance): phase 3 — month close, cash view and beyond 60 days ────────────────────────────────────────────
//
// routes/business-finance-month-close.ts (§6.5, §2.3.13), business-finance-cash.ts (§6.5, §13.3 item 27) and
// business-finance-long-term.ts (§6.5). The month close and the cash view are owner-only (BOARD_ONLY_OPERATIONS) and
// work while the module is off; GET /returns/long-term stays `authenticated` for owners, marketing deciders and
// authorized agents (non-owners only while the module is on). Every response, refusals included, is
// `Cache-Control: no-store` with amounts as canonical cents strings; no activity row carries an amount, a vendor or a
// campaign name (H11), and agents read numbers here and never carry one (H2).

/** `details.issues`: the zod issues of a refused path value, query or body. */
const businessFinanceIssues = (code: "invalid_query" | "invalid_body") =>
  z.object({ code: z.literal(code), issues: z.array(z.record(z.string(), z.unknown())) });
/**
 * The path's `month` of the month close routes is checked before any read (§5.3 step 1); a write's body after the role
 * check (decision 6 of the phase-3 integration: `invalid_body`, never an uncoded "Validation error").
 */
const businessFinanceCloseBadRequest = (body?: string) => {
  const month = "Bad request. `invalid_query`: the path's `month` is not YYYY-MM (answered before any read; `details.issues`).";
  if (!body) return codedError(month, ["invalid_query", businessFinanceIssues("invalid_query")]);
  return codedError(
    `${month} \`invalid_body\`: ${body} (\`details.issues\`).`,
    ["invalid_query", businessFinanceIssues("invalid_query")],
    ["invalid_body", businessFinanceIssues("invalid_body")],
  );
};
const businessFinanceMonthLockText =
  "It runs under the company's month lock taken exclusive, so no ledger write of the company (a batch, an entry or a " +
  "void, an exchange-rate save, the area or campaign moves of ad spend) is in flight while it changes the month.";

// Month close (Ay kapanışı, owner only)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/month-closes/{month}",
  tags: ["business-finance"],
  summary: "Read a month's close: checklist, estimated against final, summary",
  description:
    "Company owners only; works while the module is off. A closed month answers what its close stored: the checklist, " +
    "the estimated-against-final lines and the summary, with `closedAt` and `closedByName`. Any other month is computed " +
    "now in one read-only snapshot: each connected automatic source's owed and delivered days (`daysWithData` of " +
    "`daysInMonth`, owed from the source's first data day or the history start the owner chose; a source that owes no " +
    "day of the month is left out), the recurring invoices the month expects (entered, dismissed or waiting; " +
    "`recurringKey` is `<category>:<vendor slug>`), the store payout reports with their difference, the in-app ad " +
    "income and whether it is final, the five lines (`subscription_net`, `in_app_ads`, `ad_spend`, " +
    "`other_expense_total`, `profit`; `finalCents` stays null until the line's evidence is in) and the summary. " +
    "`closeBlocker` names the code `POST …/close` would refuse with now (`month_not_past`, `previous_month_open`, " +
    "`month_not_ready`) and `reopenBlocker` is `next_month_closed` while the next month is closed; both are null " +
    "otherwise. `reopenedAt` stays as history after a reopen. Read-only.",
  responses: {
    200: businessFinanceBody("BusinessMonthClose"),
    400: businessFinanceCloseBadRequest(),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/month-closes/{month}/close",
  tags: ["business-finance"],
  summary: "Close a month (Ay kapanışı)",
  description:
    `Company owners only; works while the module is off. The body is \`{}\` or left out. ${businessFinanceMonthLockText} ` +
    "Refusals in this order: 422 `month_not_past` (only a month before the current month of the finance time zone " +
    "closes), 409 `month_closed` (closed already), 409 `previous_month_open` (the month before is open and holds rows; " +
    "months close oldest first), 409 `month_not_ready` (`details.missing`: the source ids, recurring keys and " +
    "store-report source ids still missing, and whether the in-app ad income is not final yet), 422 `fx_rate_missing` " +
    "(a store report's currency has no rate on or before the month's last day). Then one `close_adjustment` row per " +
    "line where a store report differs from the month's rows (USD, dated the month's last day, final, " +
    "`adjustsMonth` the month; a second close recomputes them with a revision), every estimated row of the month " +
    "turns final, and the checklist, the lines and the summary are stored. From then on a void of one of its rows is " +
    "refused (409 `month_closed`), a new entry dated in it needs `adjustsMonth`, and that entry, a source value that " +
    "changes and an exchange rate that would reprice one of its rows are booked as prior-period adjustments in the " +
    "first open month; so is the difference of a store payout report that arrives after the close (the month keeps " +
    "its figures). Answers the month as `GET` does. Activity: " +
    "`business_finance.month_closed` `{ month, adjustments }` (a count).",
  body: businessFinanceEmptyBodySchema,
  responses: {
    200: businessFinanceBody("BusinessMonthClose"),
    400: businessFinanceCloseBadRequest("a body other than `{}`"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
    409: codedError(
      "Conflict. `month_closed`: the month is closed already. `previous_month_open`: close `details.previousMonth` " +
        "first. `month_not_ready`: the checklist is not complete (`details.missing`: ids and keys only).",
      ["month_closed", z.object({ code: z.literal("month_closed"), month: z.string() })],
      ["previous_month_open", z.object({ code: z.literal("previous_month_open"), month: z.string(), previousMonth: z.string() })],
      [
        "month_not_ready",
        z.object({
          code: z.literal("month_not_ready"),
          month: z.string(),
          missing: z.object({
            sources: z.array(z.string().uuid()),
            invoices: z.array(z.string()),
            storeReports: z.array(z.string().uuid()),
            inAppAds: z.boolean(),
          }),
        }),
      ],
    ),
    422: codedError(
      "Unprocessable. `month_not_past`: the month has not ended. `fx_rate_missing`: a store report's currency has no " +
        "rate on or before the month's last day (`details.currency`, `details.day`); type one in Ayarlar first.",
      ["month_not_past", z.object({ code: z.literal("month_not_past"), month: z.string() })],
      ["fx_rate_missing", z.object({ code: z.literal("fx_rate_missing"), currency: z.string(), day: z.string() })],
    ),
  },
});

registerForkRoute({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/month-closes/{month}/reopen",
  tags: ["business-finance"],
  summary: "Reopen a closed month",
  description:
    `Company owners only; works while the module is off. \`reason\` (1–500 characters) is stored with the reopen. ` +
    `${businessFinanceMonthLockText} Only while the next month is open (409 \`next_month_closed\`); a month that is ` +
    "not closed is answered as it is, unchanged and with no activity row. The prior-period adjustments that sources " +
    "and exchange-rate saves booked for the month's rows are folded back into those rows (the amount at the rate of " +
    "the row's day, a new revision with its history) and voided with a fixed reason, so a later re-send never counts a " +
    "correction twice; the owner's own adjustment entries stay. The rows the close made final read estimated again " +
    "(source rows, system adjustments and the typed rows the close turned final); the close adjustments stay and the " +
    "next close recomputes them. Answers the month as `GET` does. Activity: `business_finance.month_reopened` " +
    "`{ month }`, plus `foldedAdjustments` (a count) when adjustments were folded back.",
  body: businessMonthReopenSchema,
  responses: {
    200: businessFinanceBody("BusinessMonthClose"),
    400: businessFinanceCloseBadRequest("a body without a `reason` of 1–500 characters, or with another field"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
    409: codedError(
      "Conflict. `next_month_closed`: the next month is closed; reopen `details.nextMonth` first.",
      ["next_month_closed", z.object({ code: z.literal("next_month_closed"), month: z.string(), nextMonth: z.string() })],
    ),
  },
});

registerForkRouteOptionalBody({
  method: "post",
  path: "/api/companies/{companyId}/business-finance/month-closes/{month}/reminders/{recurringKey}/dismiss",
  tags: ["business-finance"],
  summary: "Count a month's recurring invoice as entered (Girildi say)",
  description:
    "Company owners only; works while the module is off. The body is `{}` or left out. Marks one recurring invoice the " +
    "month expects (`checklist.invoices[].recurringKey`, `<category>:<vendor slug>`, URL-encoded in the path) as handled " +
    `for the month, so the invoice check passes without an entry; a second dismissal changes no row. ${businessFinanceMonthLockText} ` +
    "Answers the month as `GET` does. Activity: `business_finance.reminder_dismissed` `{ month, category }` (the key " +
    "holds the vendor's slug, so only its category is logged).",
  body: businessFinanceEmptyBodySchema,
  responses: {
    200: businessFinanceBody("BusinessMonthClose"),
    400: businessFinanceCloseBadRequest("a body other than `{}`"),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkNotFound("a malformed or unknown company id, or a recurring key that is malformed or not one the month expects."),
    409: codedError(
      "Conflict. `month_closed`: the month is closed; its checklist no longer changes.",
      ["month_closed", z.object({ code: z.literal("month_closed"), month: z.string() })],
    ),
  },
});

// Cash view (Nakit, owner only)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/cash",
  tags: ["business-finance"],
  summary: "Read the month's expected cash (Nakit)",
  description:
    "Company owners only; works while the module is off. `month` (default: the current month of the finance time zone; " +
    `at most ${BUSINESS_CASH_HORIZON_MONTHS} months after it) and \`scenario\` (\`approved\`, the default, or ` +
    "`proposal`: each live area's latest pending budget from the current month on counts as approved, a request before " +
    "a draft). From the bank balance the owner typed (`PUT /cash/balance`; the balance at the start of its day): the " +
    "opening balance; the payouts dated in the month (the store pays a month's net subscription income " +
    "`storePayoutLagDays` days after that month's last day, in-app ad income is paid on day `inAppAdsPayoutDay` " +
    "`inAppAdsPayoutMonthsLater` months later; defaults 34, 21 and 1 (owner decision 2026-12-01) from the settings' `cashSettings`; a month that " +
    "has not ended counts the last complete month's figures, `projected` and estimated); the outflows by group and " +
    "schedule (the scenario's marketing plan spread evenly over the days, servers on the 1st and the 15th, AI cost on " +
    "the last day, tools and subscriptions per day, salaries and fixed costs on the 1st while their switches are on; " +
    "costs repeat the last complete month before it); the month-end balance and the other scenario's; the balances at " +
    "the end of days 7, 14, 21 and the last day; the low point; and the payout table. Settles the company's ended " +
    "finance cards first (§10.6, written as the system actor `business-finance-decisions`), so a budget request whose " +
    "card ended counts as it settled. Read-only apart from settling ended cards; no activity row.",
  query: businessCashQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessCashView"),
    400: codedError(
      `Bad request. \`invalid_query\`: a malformed or repeated \`month\` or \`scenario\`, or a month more than ` +
        `${BUSINESS_CASH_HORIZON_MONTHS} months after the current one (\`details.field: "month"\`, \`details.max\`).`,
      [
        "invalid_query",
        z.object({
          code: z.literal("invalid_query"),
          issues: z.array(z.record(z.string(), z.unknown())).optional(),
          field: z.literal("month").optional(),
          max: z.string().optional(),
        }),
      ],
    ),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
    409: codedError(
      "Conflict. `cash_balance_missing`: no bank balance was typed yet (`PUT /cash/balance`); with `details.reason: " +
        "\"balance_after_month\"` (and `details.balanceDay`) the month ends before the typed balance's day, so the view " +
        "starts later.",
      [
        "cash_balance_missing",
        z.object({
          code: z.literal("cash_balance_missing"),
          reason: z.literal("balance_after_month").optional(),
          balanceDay: z.string().optional(),
        }),
      ],
    ),
  },
});

registerForkRoute({
  method: "put",
  path: "/api/companies/{companyId}/business-finance/cash/balance",
  tags: ["business-finance"],
  summary: "Type the bank balance the cash view starts from",
  description:
    "Company owners only; works while the module is off and creates the settings row on first use. `amountCents` is " +
    "signed (a minus is an overdrawn account) and `day` runs from " +
    `${BUSINESS_CASH_BALANCE_MAX_AGE_DAYS} days back to today in the finance time zone. Stores the balance, its day and ` +
    "who typed it; the cash view starts from it. Answers the settings (`BusinessFinanceSettings`). The same balance and " +
    "day again write no row. Activity: `business_finance.cash_balance_set` `{ day }`, never the amount.",
  body: businessCashBalanceSchema,
  responses: {
    200: businessFinanceBody("BusinessFinanceSettings"),
    400: codedError(
      "Bad request. `invalid_body`: a body the schema refuses (`details.issues`). `cash_balance_day_out_of_range`: a " +
        `day after today or more than ${BUSINESS_CASH_BALANCE_MAX_AGE_DAYS} days back in the finance time zone ` +
        "(`details.field: \"day\"`, `details.min`, `details.max`).",
      ["invalid_body", businessFinanceIssues("invalid_body")],
      [
        "cash_balance_day_out_of_range",
        z.object({ code: z.literal("cash_balance_day_out_of_range"), field: z.literal("day"), min: z.string(), max: z.string() }),
      ],
    ),
    401: r.unauthorized,
    403: businessFinanceOwnerForbidden,
    404: forkCompanyNotFound,
  },
});

// Beyond 60 days (60 günden sonrası)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/returns/long-term",
  tags: ["business-finance"],
  summary: "Read the ad campaigns' returns beyond 60 days",
  description:
    `${businessFinanceReturnReaders} Then \`month\` (default: the current month of the finance time zone): the ad ` +
    "campaigns with ad spend on the month's complete days, by that spend (`projectId` and `areaId` keep one product's " +
    "or one area's), each with its 60-day ratio and verdict as on Getiri and its points at 120, 180, 270 and 365 " +
    "days: measured over the campaign's own cohorts that reached the age (`measured: true`), else a forecast, the " +
    "current 60-day ratio times the campaign's own multiplier or, without one, its product's (`measured: false`, " +
    "`multiplier` `campaign` or `product`), else null. No forecast before the campaign's oldest cohort is " +
    `${BUSINESS_LONG_TERM_MIN_HISTORY_DAYS} days old (\`reasonNoForecast\` \`history_too_short\`; also \`no_ratio60\` ` +
    "and `no_multiplier`). `expected12` is always a forecast, the 60-day ratio times the 365-day multiplier, with its " +
    "verdict by the company's thresholds and the campaign's own target; it never replaces the 60-day verdict. " +
    "`reads`: for each Adapty source of the company that was connected and is not archived (one per product; only the " +
    "asked product's with `projectId`), the state of its long-term cohort reads, whose request bodies are not verified " +
    "against the account yet: `ok` (one succeeded), `unverified` (none has succeeded yet) or `failed` (the latest one " +
    "failed; `code`, a source error code); `readAt` and `failedAt` are the latest success and failure (null when none). " +
    "The pull records a failure as `business_finance.long_term_read_failed` `{ sourceId, code, failedAt }` and never " +
    "changes the source's status, failure count or next pull for it. " +
    `${businessFinanceReturnsProductNames} Read-only: it settles no card and writes no activity row.`,
  query: businessReturnsQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessLongTermView"),
    400: codedError("Bad request. `invalid_query`: a malformed or repeated `month`, `projectId` or `areaId`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

// Fork (finance) plan 2026-12-04 Faz 2: the 1-year forecast (doc §4.12)

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/returns/forecast",
  tags: ["business-finance"],
  summary: "Read the 1-year forecast of the ad spend",
  description:
    `${businessFinanceReturnReaders} Then \`month\` (default: the current month of the finance time zone; \`projectId\` ` +
    "keeps one product's; `areaId` is accepted and has no effect). Per product the forecast models from the Adapty " +
    "cohort curves the pull keeps: the whole app's and each ad country's multipliers from 7, 30 … days to a year, the " +
    "value per install of the newest cohorts (a new ad's prior), the backtest of the multipliers and Adapty's own " +
    "12-month ratio, and the plan types' facts. The ad campaigns with spend in the last 30 days, each with its 1-year " +
    "forecast (expected return and 80 % range, the probabilities of breaking even and of reaching the target, the " +
    "returns needed at 7 and 30 days, the break-even day, the break-even and ceiling CPI, the ceiling CPT, the expected " +
    "profit and the model's decision) and its billing problems; the keywords of the last four install weeks (Adapty's " +
    "installs, trials, paid and value per install, and the ad channel's spend and CPI once sent); the billing problems " +
    "of the last 30 days; and the month's ad profit. Every forecast is an estimate: the 60-day verdicts and stop cards " +
    `do not change. ${businessFinanceReturnsProductNames} Read-only: it settles no card and writes no activity row.`,
  query: businessReturnsQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessForecastView"),
    400: codedError("Bad request. `invalid_query`: a malformed or repeated `month`, `projectId` or `areaId`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/returns/forecast/proposal",
  tags: ["business-finance"],
  summary: "Read a new ad campaign's 1-year outlook",
  description:
    `${businessFinanceReturnReaders} A proposed campaign of \`projectId\` (in \`country\` when given) gets the outlook a ` +
    "running campaign gets: its country's model (else the app's), the country's value per install as its prior, the " +
    "cost of an install `cpiCents` (given, else the country's campaigns' last 30 days, else the product's; `cpiSource`), " +
    "the planned 30-day `spendCents` (default 1 000 $), the expected 1-year return with its range, the probabilities of " +
    "breaking even and of reaching the target, the break-even day, and a test: 300 installs and their budget, then stop " +
    "when the 7-day return is below `minRoas7` (what breaking even needs at 7 days). Read-only.",
  query: businessForecastProposalQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessForecastProposalView"),
    400: codedError("Bad request. `invalid_query`: a missing `projectId`, or a malformed `country`, `cpiCents` or `spendCents`.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});

// ─── Fork (finance) AppsFlyer: the attribution read ─────────────────────────────────────────────────────────────────
//
// routes/business-finance-attribution.ts (doc/business-finance.md §8.9). `authenticated` like GET /returns: owners,
// marketing deciders and authorized agents (non-owners only while the module is on). Agents never get the AppsFlyer
// token; they read AppsFlyer's counts here (H2, H3). Not P&L: no ledger row is written for AppsFlyer.

registerForkRoute({
  method: "get",
  path: "/api/companies/{companyId}/business-finance/attribution",
  tags: ["business-finance"],
  summary: "Read what AppsFlyer counted per product and channel (not P&L)",
  description:
    `${businessFinanceReturnReaders} Then \`month\` (default: the current month of the finance time zone): for each ` +
    "product with an AppsFlyer source, AppsFlyer's installs, clicks, impressions and cost on the month's complete UTC " +
    "days (AppsFlyer's days are UTC days; `asOfDay` is yesterday in UTC), per channel (`apple_ads`, `meta`, " +
    "`google_ads`, `tiktok`, `other`, then organic as `channel: null`) with the month's totals and the top " +
    `${BUSINESS_ATTRIBUTION_TOP_CAMPAIGNS} campaigns of each channel (by installs, then cost). A cost is in the app's ` +
    "currency (`amountCents`, null when AppsFlyer sent none) and in USD at the owner's typed exchange rates " +
    "(`usdCents`, the currency's rate on or before each day); when a day with cost has no rate, `usdCents` is null and " +
    "`unconverted` is true. `sources` lists each AppsFlyer source with its status and newest data day. These are " +
    "AppsFlyer's figures: they never reach the ledger, the P&L, Bütçe or Getiri, and Apple Ads spend stays the device " +
    `source's, so nothing counts twice. ${businessFinanceReturnsProductNames.replace("`name: null`", "`projectName: null`")} ` +
    "Read-only: it settles no card and writes no activity row.",
  query: businessAttributionQuerySchema,
  responses: {
    200: businessFinanceBody("BusinessAttributionView"),
    400: codedError("Bad request. `invalid_query`: a malformed, repeated or unknown query parameter.", ["invalid_query"]),
    401: r.unauthorized,
    403: businessFinanceReaderForbidden,
    404: forkCompanyNotFound,
    409: businessFinanceDisabledForReaders,
  },
});
