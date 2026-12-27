/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as activationEvents from "../activationEvents.js";
import type * as admin from "../admin.js";
import type * as agentMachines from "../agentMachines.js";
import type * as agentTasks from "../agentTasks.js";
import type * as aiProviders from "../aiProviders.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as billingLifecycle from "../billingLifecycle.js";
import type * as billingCancellation from "../billingCancellation.js";
import type * as billingCheckout from "../billingCheckout.js";
import type * as billingDeletion from "../billingDeletion.js";
import type * as billingEntitlement from "../billingEntitlement.js";
import type * as billingEnv from "../billingEnv.js";
import type * as billingFulfill from "../billingFulfill.js";
import type * as billingGrants from "../billingGrants.js";
import type * as billingOperator from "../billingOperator.js";
import type * as billingPoll from "../billingPoll.js";
import type * as billingQueue from "../billingQueue.js";
import type * as billingReconcile from "../billingReconcile.js";
import type * as billingRetention from "../billingRetention.js";
import type * as billingReversals from "../billingReversals.js";
import type * as billingSummary from "../billingSummary.js";
import type * as billingWebhook from "../billingWebhook.js";
import type * as botEvents from "../botEvents.js";
import type * as botHandoffs from "../botHandoffs.js";
import type * as botPipelines from "../botPipelines.js";
import type * as botPolicy from "../botPolicy.js";
import type * as botRunEnd from "../botRunEnd.js";
import type * as botRuns from "../botRuns.js";
import type * as botSchedules from "../botSchedules.js";
import type * as botViews from "../botViews.js";
import type * as bots from "../bots.js";
import type * as chatApps from "../chatApps.js";
import type * as chatGoals from "../chatGoals.js";
import type * as chatImages from "../chatImages.js";
import type * as chatWaits from "../chatWaits.js";
import type * as checkpointComparison from "../checkpointComparison.js";
import type * as checkpoints from "../checkpoints.js";
import type * as conversations from "../conversations.js";
import type * as credits from "../credits.js";
import type * as creatorProfiles from "../creatorProfiles.js";
import type * as crons from "../crons.js";
import type * as envKeyRewrap from "../envKeyRewrap.js";
import type * as envRefs from "../envRefs.js";
import type * as envVars from "../envVars.js";
import type * as errors from "../errors.js";
import type * as feedback from "../feedback.js";
import type * as fileContents from "../fileContents.js";
import type * as fileUploads from "../fileUploads.js";
import type * as files from "../files.js";
import type * as folderRepo from "../folderRepo.js";
import type * as githubSync from "../githubSync.js";
import type * as helperMessages from "../helperMessages.js";
import type * as helperReports from "../helperReports.js";
import type * as hosting from "../hosting.js";
import type * as http from "../http.js";
import type * as integrations from "../integrations.js";
import type * as internalKey from "../internalKey.js";
import type * as leadChats from "../leadChats.js";
import type * as liveText from "../liveText.js";
import type * as maintenance from "../maintenance.js";
import type * as messageQueue from "../messageQueue.js";
import type * as messageSteps from "../messageSteps.js";
import type * as modelRelay from "../modelRelay.js";
import type * as modelSpend from "../modelSpend.js";
import type * as pausedPreviews from "../pausedPreviews.js";
import type * as pinnedPages from "../pinnedPages.js";
import type * as platformCatalog from "../platformCatalog.js";
import type * as projectCascade from "../projectCascade.js";
import type * as projectCopy from "../projectCopy.js";
import type * as projectCreate from "../projectCreate.js";
import type * as projectNotes from "../projectNotes.js";
import type * as projectPictures from "../projectPictures.js";
import type * as projectSetup from "../projectSetup.js";
import type * as provenance from "../provenance.js";
import type * as publicPreviews from "../publicPreviews.js";
import type * as projects from "../projects.js";
import type * as promoClaims from "../promoClaims.js";
import type * as proofPoints from "../proofPoints.js";
import type * as pushSend from "../pushSend.js";
import type * as pushSubscriptions from "../pushSubscriptions.js";
import type * as rerun from "../rerun.js";
import type * as runQuestions from "../runQuestions.js";
import type * as runReports from "../runReports.js";
import type * as runtimeHandles from "../runtimeHandles.js";
import type * as sandboxConnections from "../sandboxConnections.js";
import type * as secretScan from "../secretScan.js";
import type * as shareCheck from "../shareCheck.js";
import type * as showcase from "../showcase.js";
import type * as showcaseComments from "../showcaseComments.js";
import type * as showcaseEntry from "../showcaseEntry.js";
import type * as sketches from "../sketches.js";
import type * as skills from "../skills.js";
import type * as stats from "../stats.js";
import type * as swarm from "../swarm.js";
import type * as system from "../system.js";
import type * as userPreferences from "../userPreferences.js";
import type * as users from "../users.js";
import type * as waitingMessages from "../waitingMessages.js";
import type * as waitlist from "../waitlist.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  activationEvents: typeof activationEvents;
  admin: typeof admin;
  agentMachines: typeof agentMachines;
  agentTasks: typeof agentTasks;
  aiProviders: typeof aiProviders;
  auth: typeof auth;
  billing: typeof billing;
  billingLifecycle: typeof billingLifecycle;
  billingCancellation: typeof billingCancellation;
  billingCheckout: typeof billingCheckout;
  billingDeletion: typeof billingDeletion;
  billingEntitlement: typeof billingEntitlement;
  billingEnv: typeof billingEnv;
  billingFulfill: typeof billingFulfill;
  billingGrants: typeof billingGrants;
  billingOperator: typeof billingOperator;
  billingPoll: typeof billingPoll;
  billingQueue: typeof billingQueue;
  billingReconcile: typeof billingReconcile;
  billingRetention: typeof billingRetention;
  billingReversals: typeof billingReversals;
  billingSummary: typeof billingSummary;
  billingWebhook: typeof billingWebhook;
  botEvents: typeof botEvents;
  botHandoffs: typeof botHandoffs;
  botPipelines: typeof botPipelines;
  botPolicy: typeof botPolicy;
  botRunEnd: typeof botRunEnd;
  botRuns: typeof botRuns;
  botSchedules: typeof botSchedules;
  botViews: typeof botViews;
  bots: typeof bots;
  chatApps: typeof chatApps;
  chatGoals: typeof chatGoals;
  chatImages: typeof chatImages;
  chatWaits: typeof chatWaits;
  checkpointComparison: typeof checkpointComparison;
  checkpoints: typeof checkpoints;
  conversations: typeof conversations;
  credits: typeof credits;
  creatorProfiles: typeof creatorProfiles;
  crons: typeof crons;
  envKeyRewrap: typeof envKeyRewrap;
  envRefs: typeof envRefs;
  envVars: typeof envVars;
  errors: typeof errors;
  feedback: typeof feedback;
  fileContents: typeof fileContents;
  fileUploads: typeof fileUploads;
  files: typeof files;
  folderRepo: typeof folderRepo;
  githubSync: typeof githubSync;
  helperMessages: typeof helperMessages;
  helperReports: typeof helperReports;
  hosting: typeof hosting;
  http: typeof http;
  integrations: typeof integrations;
  internalKey: typeof internalKey;
  leadChats: typeof leadChats;
  liveText: typeof liveText;
  maintenance: typeof maintenance;
  messageQueue: typeof messageQueue;
  messageSteps: typeof messageSteps;
  modelRelay: typeof modelRelay;
  modelSpend: typeof modelSpend;
  pausedPreviews: typeof pausedPreviews;
  pinnedPages: typeof pinnedPages;
  platformCatalog: typeof platformCatalog;
  projectCascade: typeof projectCascade;
  projectCopy: typeof projectCopy;
  projectCreate: typeof projectCreate;
  projectNotes: typeof projectNotes;
  projectPictures: typeof projectPictures;
  projectSetup: typeof projectSetup;
  projects: typeof projects;
  provenance: typeof provenance;
  publicPreviews: typeof publicPreviews;
  promoClaims: typeof promoClaims;
  proofPoints: typeof proofPoints;
  pushSend: typeof pushSend;
  pushSubscriptions: typeof pushSubscriptions;
  rerun: typeof rerun;
  runQuestions: typeof runQuestions;
  runReports: typeof runReports;
  runtimeHandles: typeof runtimeHandles;
  sandboxConnections: typeof sandboxConnections;
  secretScan: typeof secretScan;
  shareCheck: typeof shareCheck;
  showcase: typeof showcase;
  showcaseComments: typeof showcaseComments;
  showcaseEntry: typeof showcaseEntry;
  sketches: typeof sketches;
  skills: typeof skills;
  stats: typeof stats;
  swarm: typeof swarm;
  system: typeof system;
  userPreferences: typeof userPreferences;
  users: typeof users;
  waitingMessages: typeof waitingMessages;
  waitlist: typeof waitlist;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
