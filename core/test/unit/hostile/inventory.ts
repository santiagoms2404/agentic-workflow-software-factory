import assert from "node:assert/strict";
import { assertRatchet } from "../meta/_ratchet.ts";
import type { SourceSite } from "./source-sites.ts";

// Site keys name the file, enclosing routine and exact call. Line numbers are
// diagnostics, not assignments: edits elsewhere in a file cannot move a site.
// A repeated call in the same routine also gets an occurrence suffix.
// Each shard starts witnessing its rows when its own adapters land.
export const SHARD_SITES = {
  // Persistence decoders.
  T02: [
    "core/src/persistence/attempt-lock.ts :: decodeLockHolder :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/persistence/closure-tail.ts :: landingJournalTail.accept :: JSON.parse(decodePersistenceUtf8(line))",
    "core/src/persistence/journal.ts :: readJournalTail :: JSON.parse(decodePersistenceUtf8(last.bytes))",
    "core/src/persistence/journal.ts :: readJournalTail :: JSON.parse(decodePersistenceUtf8(previous.bytes))",
    "core/src/persistence/journal.ts :: wholeRecordSeq :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/persistence/project-closure-journal.ts :: projectClosureJournalRecords :: JSON.parse(decodePersistenceUtf8(bytes.subarray(start, end)))",
    "core/src/persistence/project-closure-journal.ts :: streamProjectClosureJournalRecords :: JSON.parse(decodePersistenceUtf8(Buffer.from(line, \"latin1\")))",
    "core/src/persistence/replay.ts :: decodeRecordedStatus :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/persistence/replay.ts :: scanJournalText :: JSON.parse(typeof line === \"string\" ? line : decodePersistenceUtf8(line))",
    "core/src/persistence/status-store.ts :: decodeStatus :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/persistence/status-store.ts :: decodeOptionalStatus :: JSON.parse(text)",
  ],
  // Run-control decoders.
  T03: [
    "core/src/execution/continuity-store.ts :: ContinuityStore.load :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/execution/continuity-store.ts :: InterruptedTurnStore.read :: JSON.parse(text)",
    "core/src/execution/launcher-barrier.ts :: decodeLaunchPayload :: JSON.parse(utf8.decode(Buffer.from(encoded, \"base64url\")))",
    "core/src/execution/launcher-barrier.ts :: parseIdentityLine :: JSON.parse(line)",
    "core/src/execution/operation-lease.ts :: holder :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/git/protected-reconcile.ts :: inspectProtectedPublication :: JSON.parse(state.status.configSnapshotJson)",
    "core/src/workflow/plan-author-input.ts :: readPlanAuthorInput :: JSON.parse(privateText(io.read, runtime, output.runtimeFiles.tickets, PLAN_AUTHOR_TABLE_MAX_BYTES))",
    "core/src/workflow/protected-grants.ts :: inspectProtectedCandidate :: JSON.parse(state.status.configSnapshotJson)",
    "core/src/workflow/protected-grants.ts :: verifyConsumedProtectedGrant :: JSON.parse(state.status.configSnapshotJson)",
    "core/src/workflow/prove/bind.ts :: bindProveRecipe :: JSON.parse(decodePersistenceUtf8(raw))",
    "core/src/workflow/prove/corpus.ts :: readProvingGroundItem :: JSON.parse(decodePersistenceUtf8(io.read(path)))",
    "core/src/workflow/review-diff-delivery.ts :: deliverReviewDiff :: JSON.parse(decodePersistenceUtf8(await io.read(join(directory, indexFile))))",
    "core/src/workflow/visual-references.ts :: assertRouteDeliversImages :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/workflow/visual-references.ts :: parseJson :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/workflow/visual-references.ts :: parseRecordedVisualBoundLine :: JSON.parse(line)",
  ],
  // Transport decoders.
  T04: [
    "core/src/adapters/claude-code-stream.ts :: ClaudeStreamDecoder.decode :: JSON.parse(text)",
    "core/src/adapters/pi-codex-stream.ts :: PiStreamDecoder.decode :: JSON.parse(text)",
    "core/src/adapters/pi-codex.ts :: readPiSessionFile :: JSON.parse(line)",
    "core/src/adapters/stub.ts :: StubAdapter.<computed> :: JSON.parse(text)",
    "core/src/decision/jev-transport.ts :: parseJevRequestBody :: JSON.parse(requestText)",
    "core/src/decision/jev-transport.ts :: JevTransport.ask :: JSON.parse(responseText)",
    "core/src/doctor/quota.ts :: quotaDiagnostics :: JSON.parse(text)",
    "core/src/quota/parse.ts :: parseQuotaReadout :: JSON.parse(rawText)",
  ],
  // Readout decoders.
  T05: [
    "core/src/api/routes.ts :: parseJson :: JSON.parse(value)",
    "core/src/cli/commands/group.ts :: readGroupJson :: JSON.parse(await readInput(path))",
    "core/src/cli/commands/preview.ts :: decodePreviewLease :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/cli/commands/preview.ts :: decodePreviewRecord :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/cli/commands/review-record.ts :: decodeAttemptEvidenceRow :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/cli/commands/rework.ts :: decodePriorBuildRow :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/closure/readout.ts :: tornClaimsLanding :: JSON.parse(text)",
    "core/src/metrics/phase-facts.ts :: decodeModelFact :: JSON.parse(modelJson)",
    "core/src/metrics/phase-facts.ts :: decodeRouteFact :: JSON.parse(routeJson)",
    "core/src/metrics/role-rows.ts :: decodeOwnerAttribution :: JSON.parse(payloadJson)",
    "core/src/metrics/role-rows.ts :: decodeRunReplay :: JSON.parse(payloadJson)",
    "core/src/metrics/route-arm-replays.ts :: findingsOf :: JSON.parse(payloadJson)",
    "core/src/metrics/route-arm-replays.ts :: decodeCommandChecks :: JSON.parse(checksJson)",
    "core/src/metrics/task-class.ts :: decodeShiftClassStatus :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/observability/projector.ts :: decodePendingRoute :: JSON.parse(payloadJson)",
    "core/src/observability/projector.ts :: decodePhaseRouteEvent :: JSON.parse(payloadJson)",
    "core/src/observability/projector.ts :: decodeRouteSnapshot :: JSON.parse(snapshotJson)",
    "core/src/observability/queries.ts :: decodeCandidateDiffStat :: JSON.parse(payloadJson)",
    "core/src/observability/queries.ts :: decodeRouteReadout :: JSON.parse(payloadJson)",
    "dashboard/src/canvas-pins.ts :: readPins :: JSON.parse(raw)",
    "dashboard/src/theme-preferences.ts :: decodeLabPalette :: JSON.parse(raw)",
  ],
  // Structured-document decoders.
  T06: [
    "core/src/config/effective-config.ts :: redactConfigSnapshotJson :: JSON.parse(snapshotJson)",
    "core/src/contracts/interrupted-turn.ts :: assertTurnCheckpoint :: JSON.parse(tool.argumentsJson)",
    "core/src/contracts/interrupted-turn.ts :: assertTurnCheckpoint :: JSON.parse(tool.resultJson)",
    "core/src/contracts/parse-envelope.ts :: tryParseObject :: JSON.parse(text)",
    "core/src/gates/artifacts.ts :: jsonParses :: JSON.parse(observed.content!)",
    "core/src/gates/review.ts :: observedDeliveredReads :: JSON.parse(event.inputSummary)",
    "core/src/planning/evidence.ts :: assertAttemptProjection :: JSON.parse(decodePersistenceUtf8(bytes))",
    "core/src/policy/redaction.ts :: scrubJsonText :: JSON.parse(json)",
  ],
  // YAML parsers.
  T07: [
    "core/src/closure/tree.ts :: ticketFrontmatter :: parseDocument(fm)",
    "core/src/config/load.ts :: loadConfig :: parseYaml(yamlText)",
    "core/src/persistence/plan-ticket-body.ts :: parsePlanTicketIdentity :: parseDocument(match[1] ?? \"\")",
    "core/src/persistence/plan-tickets.ts :: parsePlanTicketData :: parseDocument(split[1] ?? \"\")",
    "core/src/persistence/ticket-store.ts :: parseStoredTicket :: parseDocument(split.frontmatter)",
    "core/src/planning/evidence.ts :: parseRegisteredTicket :: parse(match[1]!)",
    "core/src/registry/catalog.ts :: loadCatalog :: parseYaml(yamlText)",
    "core/src/registry/contracts.ts :: loadContractProjection :: parseYaml(yamlText)",
    "core/src/registry/placement.ts :: loadPlacement :: parseYaml(yamlText)",
    "core/src/workflow/visual-references.ts :: parseVisualBinding :: parseYaml(text)",
  ],
  // Phase envelope dispatch.
  T08: [
    "core/src/contracts/parse-envelope.ts :: parseEnvelope :: Value.Check(schema, extracted.value)",
  ],
  // Host records.
  T09: [
    "core/src/contracts/attribution-record.ts :: assertAttributionRecord :: Value.Check(schema, value)",
    "core/src/contracts/attribution-record.ts :: assertTrapLink :: Value.Check(TrapLinkSchema, value)",
    "core/src/contracts/candidate-seed.ts :: assertCandidateSeed :: Value.Check(CandidateSeedSchema, value)",
    "core/src/contracts/closure-record.ts :: assertClosureRecord :: Value.Check(ClosureRecordSchema, value)",
    "core/src/contracts/command-ledger.ts :: assertCommandDispatchIntent :: Value.Check(CommandDispatchIntentSchema, value)",
    "core/src/contracts/command-ledger.ts :: assertCommandDispatchResult :: Value.Check(CommandDispatchResultSchema, value)",
    "core/src/contracts/command-ledger.ts :: assertCommandOccurrenceClosed :: Value.Check(CommandOccurrenceClosedSchema, value)",
    "core/src/contracts/command-ledger.ts :: assertCommandOccurrenceOpened :: Value.Check(CommandOccurrenceOpenedSchema, value)",
    "core/src/contracts/decision-record.ts :: assertDecisionRecord :: Value.Check(DecisionRecordSchema, value)",
    "core/src/contracts/doctor-readout.ts :: assertDoctorReadout :: Value.Check(DoctorReadoutSchema, value)",
    "core/src/contracts/driver-preflight.ts :: assertDriverPreflightRecord :: Value.Check(DriverPreflightRecordSchema, value)",
    "core/src/contracts/driver-preflight.ts :: assertGrantRefusedRecord :: Value.Check(GrantRefusedRecordSchema, value)",
    "core/src/contracts/driver-preflight.ts :: assertPreflightRefusedRecord :: Value.Check(PreflightRefusedRecordSchema, value)",
    "core/src/contracts/driver-preflight.ts :: assertRequestConfirmationRecord :: Value.Check(RequestConfirmationRecordSchema, value)",
    "core/src/contracts/host-validation.ts :: assertHostValidationProgress :: Value.Check(HostValidationProgressSchema, value)",
    "core/src/contracts/interrupted-turn.ts :: assertTurnBinding :: Value.Check(TurnBindingSchema, value)",
    "core/src/contracts/interrupted-turn.ts :: assertTurnCheckpoint :: Value.Check(InterruptedTurnCheckpointSchema, value)",
    "core/src/contracts/next-steps.ts :: assertNextSteps :: Value.Check(NextStepsSchema, value)",
    "core/src/contracts/owner-amendment.ts :: assertDeliveryTarget :: Value.Check(deliveryTargetSchema, expected)",
    "core/src/contracts/owner-amendment.ts :: assertOwnerAmendment :: Value.Check(OwnerAmendmentSchema, value)",
    "core/src/contracts/owner-amendment.ts :: assertOwnerAmendmentDelivery :: Value.Check(OwnerAmendmentDeliverySchema, value)",
    "core/src/contracts/phase-recovery.ts :: assertPhaseRecovery :: Value.Check(PhaseRecoverySchema, value)",
    "core/src/contracts/plan-admission.ts :: assertPlanAdmissionRecord :: Value.Check(PlanAdmissionRecordSchema, value)",
    "core/src/contracts/protected-grant.ts :: assertProtectedCandidateAuthorization :: Value.Check(ProtectedCandidateAuthorizationSchema, value)",
    "core/src/contracts/protected-grant.ts :: assertProtectedCandidateBinding :: Value.Check(ProtectedCandidateBindingSchema, value)",
    "core/src/contracts/protected-grant.ts :: assertProtectedConsumption :: Value.Check(ProtectedGrantConsumptionSchema, value)",
    "core/src/contracts/protected-grant.ts :: assertProtectedGrant :: Value.Check(ProtectedGrantSchema, value)",
    "core/src/contracts/proving-ground.ts :: assertProvingGroundItem :: Value.Check(schema, value)",
    "core/src/contracts/proving-ground.ts :: assertReplayRecord :: Value.Check(ReplayRecordSchema, value)",
    "core/src/contracts/resume-instruction.ts :: assertResumeInstruction :: Value.Check(ResumeInstructionSchema, value)",
    "core/src/contracts/ticket-selection-record.ts :: assertTicketSelection :: Value.Check(TicketSelectionSchema, record)",
    "core/src/contracts/traps-readout.ts :: assertTrapsReadout :: Value.Check(TrapsReadoutSchema, value)",
  ],
  // Application contracts.
  T10: [
    "core/src/cli/commands/init.ts :: validateInitOutput :: Value.Check(InitOutputSchema, output)",
    "core/src/cli/commands/new.ts :: assertNewShiftSelection :: Value.Check(ShiftManifestSchema, shift)",
    "core/src/cli/commands/preview.ts :: decodePreviewRecord :: Value.Check(PreviewRecordSchema, parsed)",
    "core/src/cli/commands/project.ts :: validateProjectRegisterOutput :: Value.Check(ProjectRegisterOutputSchema, output)",
    "core/src/cli/commands/review-record.ts :: readEnvelopeEvidence :: Value.Check(StoredEnvelopeSchema(Type.Null()), invalidEnvelope)",
    "core/src/cli/commands/review-record.ts :: readEnvelopeEvidence :: Value.Check(storedSchema, envelopeCandidate)",
    "core/src/cli/commands/review-record.ts :: recordedReviews :: Value.Check(ReviewOutputSchema, envelope.payload)",
    "core/src/cli/commands/review-record.ts :: recordedReviews :: Value.Parse(ReviewOutputSchema, envelope.payload)",
    "core/src/config/init-template.ts :: buildMinimalConfig :: Value.Check(AwsfConfigSchema, config)",
    "core/src/config/load.ts :: loadConfig :: Value.Check(AwsfConfigSchema, doc)",
    "core/src/metrics/task-class.ts :: compileWithDiagnostics :: Value.Check(ShiftManifestSchema, source.shift)",
    "core/src/metrics/task-class.ts :: immutableInputKey :: Value.Check(ShiftManifestSchema, source.shift)",
    "core/src/metrics/task-class.ts :: shiftTaskClasses :: Value.Check(ShiftManifestSchema, source.shift)",
    "core/src/observability/run-report.ts :: latestEnvelope :: Value.Check(payloadSchema, record.envelope.payload)",
    "core/src/observability/run-report.ts :: latestEnvelope :: Value.Parse(payloadSchema, record.envelope.payload)",
    "core/src/planning/schema.ts :: eventValue :: Value.Check(EventSchema, value)",
    "core/src/planning/schema.ts :: narrativeValue :: Value.Check(NarrativeSchema, value)",
    "core/src/planning/schema.ts :: proposalValue :: Value.Check(ProposalSchema, value)",
    "core/src/planning/schema.ts :: referenceValue :: Value.Check(ReferenceSchema, value)",
    "core/src/registry/catalog.ts :: assertStructure :: Value.Check(ProjectCatalogSchema, doc)",
    "core/src/registry/contracts.ts :: assertStructure :: Value.Check(ContractProjectionSchema, doc)",
    "core/src/registry/placement.ts :: assertStructure :: Value.Check(PlacementSchema, doc)",
    "core/src/registry/plan-admission.ts :: planAdmissionDocuments :: Value.Check(PlanAdmissionTicketSchema, row)",
    "core/src/registry/plan-agreement.ts :: lightTicketAgreement :: Value.Check(TicketSchema, record.frontmatter)",
    "core/src/workflow/candidate-seed.ts :: readAdoptionCreation :: Value.Check(CandidateAdoptionEvidenceSchema, evidence.adoption)",
    "core/src/workflow/plan-author-input.ts :: readPlanAuthorInput :: Value.Check(PlanAuthorOutputSchema, output)",
    "core/src/workflow/shift/compile.ts :: compileShift :: Value.Check(ShiftManifestSchema, manifest)",
    "core/src/workflow/shift/compile.ts :: assertShiftBriefIntent :: Value.Check(PlanOutputSchema, intent)",
    "core/src/workflow/visual-references.ts :: parseVisualBinding :: Value.Check(VisualReferenceBindingSchema, doc)",
    "core/src/workflow/visual-references.ts :: verifyVisualReferences :: Value.Check(VisualReferenceDigestsSchema, digests)",
    "core/src/workflow/visual-references.ts :: verifyVisualReferences :: Value.Check(VisualReferenceIndexSchema, index)",
    "core/src/workflow/visual-references.ts :: isVisualBound :: Value.Check(VisualReferencesBoundSchema, value)",
  ],
  // T17 opens this shard; T01 assigns no sites to it.
  "saved-session": [],
} as const;

export type Shard = keyof typeof SHARD_SITES;

// Parsers outside the JSON/YAML/TypeBox source scanner still need witnesses.
export const SHARD_UNSCANNED_BOUNDARIES: Readonly<Partial<Record<Shard, readonly string[]>>> = {
  T06: ["plan HTML task layout", "ticket build prompt", "ticket handoff section"],
  T09: [
    "awsf.attribution/v1", "awsf.attribution/v2", "awsf.shift-manifest/v1", "awsf.preview/v1", "awsf.proving-ground-item/v1", "BuildItem",
    "ToolCheckpoint", "TurnCheckpointReference", "TurnCapabilityKey", "PublishedResult", "CandidateAdoptionEvidence", "PlanAdmissionTicket", "Ticket",
    "VisualReferenceBinding", "VisualReferenceIndex", "VisualReferenceDigests", "VisualReferencesBound", "VisualObservation",
    "NormalizedEvent", "StoredEnvelope",
  ],
};

// This ratchet may only shrink. These clones parse their own serialization,
// produced in the same expression, not a boundary input. Pin the whole line.
export const INTERNAL_SITES: ReadonlyMap<string, string> = new Map([
  ["core/src/contracts/typebox.ts :: toJsonSchema :: JSON.parse(JSON.stringify(schema))",
    "const emitted = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;"],
  ["core/src/planning/views.ts :: bounded :: JSON.parse(canonical(value))",
    "const text = JSON.stringify(JSON.parse(canonical(value)) as unknown, null, 2) + \"\\n\";"],
]);

// Pending defects are not site exemptions: the enclosing parse still has a witness.
// Remove the exact entry with its owner fix at G04-1.
export const PENDING_SITES: ReadonlyMap<string, { readonly path: string; readonly line: string }> = new Map([
  ["T06:scrubCredentials/own-proto", {
    path: "core/src/policy/redaction.ts",
    line: "output[key] = credentialKey(key) ? REDACTED_VALUE : visit(child);",
  }],
]);

export function assertInventory(
  sites: readonly SourceSite[],
  shards: Readonly<Record<string, readonly string[]>> = SHARD_SITES,
  internal: ReadonlyMap<string, string> = INTERNAL_SITES,
): void {
  const assigned = new Set(internal.keys());
  for (const [shard, keys] of Object.entries(shards)) {
    for (const key of keys) {
      assert.ok(!assigned.has(key), `${shard}: duplicate site assignment: ${key}`);
      assigned.add(key);
    }
  }
  assertRatchet(sites.map(site => site.key), assigned);
  for (const site of sites) {
    const exactLine = internal.get(site.key);
    if (exactLine !== undefined) assert.equal(site.lineText, exactLine, `changed internal line ${site.line}: ${site.key}`);
  }
}
