# Security Specification — Jarvis v4 Cerebro, Episodic Recall, Skills & MCP Registry Rules

## 1. Data Invariants
1. All `users/{userId}` profiles, `memories`, `episodes`, `skills`, `mcpServers`, and `auditLogs` belong strictly to the authenticated, email-verified user where `request.auth.uid == userId`.
2. `uid` / `ownerId` and `createdAt` are immutable after creation; timestamps must equal `request.time`.
3. Every string and array field (`embedding` <= 256, `args` <= 12, `transcriptText` <= 16000, `validatedScript` <= 6000) is strictly bounded in size and type-checked.
4. `UserProfile` enforces `visualTheme in ['jarvis', 'ruby']` and `defaultMissionCycles` integer bounded `1..5`.
5. `auditLogs` are append-only (`update` disabled).
6. `mcpServers` validates `transport in ['remote_http', 'local_stdio']` and forbids arbitrary unvalidated payload keys.

## 2. Adversarial Payloads Covered
1. Unauthenticated read/write on `/users/uid1`.
2. Unverified email (`email_verified == false`) attempting write on `/users/uid1/episodes/ep1` or `/users/uid1/skills/sk1`.
3. Cross-user read/list on `/users/otherUid/mcpServers` or `/users/otherUid/skills`.
4. Shadow field injection (`isAdmin: true`) on `UserProfile`, `ValidatedSkill`, or `McpServerConfig` create.
5. `ownerId` spoofing (`ownerId: "victim"`) inside `/users/attacker/skills/sk1`.
6. Oversized `embedding` array (> 256 floats) or non-numeric embedding element.
7. Oversized `transcriptText` (> 16000 chars) on `ConversationEpisode` or `validatedScript` (> 6000 chars) on `ValidatedSkill`.
8. Invalid `transport` enum (`"ssh_exec"`) on `McpServerConfig` or invalid `domain` enum on `ValidatedSkill`.
9. Oversized `args` list (> 12 entries) on `McpServerConfig`.
10. Modifying immutable `createdAt` or `ownerId` during `ConversationEpisode` or `ValidatedSkill` update.
11. Attempting `update` on immutable `auditLogs/{logId}`.
12. Invalid `cognitiveMode`, `vadSensitivity`, `visualTheme`, `huntThrottleLevel`, or out-of-range `defaultMissionCycles` (> 5 or < 1) on `UserProfile` update.
13. Invalid `domain` or out-of-bounds `score`/`avgLatencyMs` on `modelRankings`, or tampering with immutable `domain`/`modelId`.
14. Invalid `status` enum or oversized `title`/`details` on `reminders`, or cross-user access.

