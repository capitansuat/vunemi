# Long desktop tasks

An interactive desktop task starts with 30 model steps. A read-only task can
continue for two more segments of 30 steps each. The final request for a
partial answer can still run after the step limit. A user can ask to continue
a stopped task in a new run.

## Segment boundaries

The desktop preserves one run ID across automatic segments. Browser tabs,
tool call IDs, the active conversation and the progress monitor stay with
that owner. Only the final settlement releases the browser and helper.
Each extension waits for the checkpoint to be saved. A queued request, Stop,
changed owner, open decision or failed checkpoint prevents the extension.
Pause holds work at a safe boundary.

The orchestrator checks for new observations or supported plan progress in
at least three of the last six model turns, including the last turn.
A completed plan, uncertain effects, non-read operations, native or file
execution modes, quoted requests and unattended jobs do not qualify.
The controller clears per-task grants and bulk approvals at the boundary.
A later non-read action requires fresh approval.

The extension limits are 15 minutes, 500,000 reported prompt and completion
tokens combined, and 120 proposed tool calls across the run. They govern
admission to further work. They do not interrupt a call already in progress
or guarantee an exact billing ceiling. Missing usage disables extension.
See [task-orchestrator.ts](../packages/agent-core/src/task-orchestrator.ts).

## Isolated analysis

The parent can choose task_delegate for analysis, review or synthesis after
at least two available reads and either an accepted plan or eight operations.
This requires an 8,192-token window or larger and sufficient remaining space.
Specialized workflows and scheduled tasks retain their normal tool lists.

Each child receives a separate prompt and no tools. It receives a question, up to four selected read excerpts and
up to three completed dependencies. The run keeps up to 16 source excerpts
of 3,200 characters each. There are four attempts per run. Completed,
redacted summaries of up to 1,600 characters remain in the task events.
A resumed run can reuse these summaries by ID but must obtain fresh source
reads. A child result cannot serve as a completion receipt.

The model can decline to delegate. Child requests can add latency and token
usage. In Settings, the subagent model follows the main model by default.
Selecting another local model affects only delegated analysis. The built-in
engine opens a separate text-only server on first use, checks memory without
reclaiming the parent, and releases it when the run settles. Both sets of
weights may reside in memory at once. External servers manage their own
model residency. A missing model or insufficient memory for a second
built-in server fails the delegation without rerouting it to the parent. See
[subtask.ts](../packages/agent-core/src/subtask.ts).

## Stage 7 execution checks

Desktop sessions select automatic delegation. Explicit sequential collection
requests stay on the parent unless the request also asks for analysis or
delegation. Passing `subtasks: true` directly to the core keeps delegation
available for controlled comparisons. The source IDs appear in individual
read receipts, so the model does not receive a new list of all available
sources every turn. The parent retains the original read results.

A two-call batch may overlap one authorized read with analysis on a different
model when the analysis uses only earlier sources and finished dependencies.
The parent waits for both before continuing. Calls sharing the model, reads
that require a task permission, foreground operations, mutations and dependent
analyses remain serial. The controller checks source identifiers such as
`INV-123` against analysis text. A mismatch sets `checkSources` for review.
This heuristic cannot validate every statement or infer semantic accuracy.

The assessor checks each recorded step against its run and successful work
receipt. On resume the task context identifies remaining steps and unresolved
effects. A new observation does not prove an uncertain write succeeded.
Repeated desktop inputs use the current accessibility tree or background
target values. Changing only the snapshot ID does not allow a third identical
input to an unchanged screen.

For explicitly exhaustive requests using a cursor argument and a JSON
`next` field, the controller records the digest of the expected next cursor
in the read event. The same tool must consume it before a terminal null
can clear the outstanding read. An early answer is withheld and the model
gets up to two reminders without progress, subject to the normal segment
limits. The controller never turns a cursor into a tool invocation.
Partial-page requests retain their normal behavior.

## Stage 8 scheduling and review

Only an eligible two-call batch can overlap. The first call must be a
read and the second a tool-free analysis on another model. Analysis
references must already exist and dependencies must be complete. The
scheduler never guesses dependencies from prose or parallelizes writes.

The desktop asks the engine about each candidate. It reserves estimated
additional model and context memory plus 1 GiB, checks memory pressure
when available and requires one-minute load below 1.25 times the logical
CPU count. Tuning and model loading take priority. An error from the
resource callback selects serial execution. Providers without this
optional callback retain the earlier scheduling behavior.

A negative structured read verdict (correct, verified or valid set to
false) disables subsequent overlap. Identifier coverage and requested
order are checked against the supplied sources. These checks cannot
verify arbitrary claims. An incomplete parallel analysis can be retried
once after the read, within the existing four-attempt budget. Only the
tool-free child is retried. Unresolved sources remain marked for review.

Chat shows the child model, execution mode and estimated local memory
while running. Retry and review indicators survive completion. Model
memory is an estimate and differs from sampled server RSS in the
[local comparison](../research/stage8/README.md).

Long unplanned read-only page traversals with sufficient receipts can
omit manual progress updates. Active plans, missing evidence and
pending writes continue through the existing progress checks.

## Stage 9 automatic delegation

The existing eligibility checks run first. In automatic mode with a
different child model, optional analysis is offered for comparisons,
review and similar analytical goals, or when at least 12 retained reads
or 2,400 characters of evidence are available. A direct delegation
request bypasses the size preference only. It cannot override source,
permission, safety, context or resource checks. Single-model sessions
and explicit test-driver scheduling keep their existing behavior.

Each desktop conversation remembers at most eight completed analysis
durations and review outcomes per parent/child pair, up to 16 pairs.
The measured wall time includes any retry and wait for a sibling read.
There are no source excerpts or answers in this history. Loading or
resetting a conversation clears it. After three samples, a mean duration
of at least ten seconds or review/retry rate of at least one half
raises the threshold to 14 reads or 6,000 characters. Larger tasks can
still add new samples. These initial thresholds are heuristics.

The reviewer can flag explicit batch-to-flag assignments and simple
numeric or relational claims from JSON records with id, value and unit.
It does not infer units, convert measurements, or validate arbitrary
prose. Ambiguous results still require the parent to examine the sources.
The existing retry, tool isolation and attempt limits remain in effect.

The [local comparison](../research/stage9/README.md) uses forced
scheduling to repeat the same work. Separate tests exercise automatic
eligibility, session isolation and mismatched claims.

## Stage 10 independent source analysis

A selected secondary model and an eligible analysis request can split two
to four already-read sources. In the analysis question, use a phrase such as
"Analyze each file independently" or "Her dosyayı ayrı incele". The model
receives this hint in automatic mode. Comparative requests, dependencies,
nested analysis results, single-model sessions and calls paired with a
simultaneous read keep their previous execution path. Each split consumes
one existing analysis attempt per source. No split exceeds the remaining
budget of four. The scheduler cannot grant permissions or initiate a read.

The child takes odd-numbered sources and the primary takes even-numbered
sources. Each model processes its own queue in the background of the other.
One live resource check gates the batch. Missing or negative permission to
overlap runs the same work sequentially. There is at most one outstanding
request per model. Analysis requests have no tools, history, or inherited
permissions. Cancellation signals both models and stops queued work. Both
lanes settle before the parent can take actions or save the next checkpoint.

Results retain the original source order, model and per-source status under
the existing delegation receipt. Failed, incomplete and conflicting results
are marked for parent review. Structured comparisons cover exact numeric
claims, simple identifier and value pairs, and a narrow subset of unquoted
three-column tables with explicit status filters. The controller cannot
determine truth from agreement or infer arbitrary semantics. A conflict
names both sources and does not override either. The parent still has to use
the original evidence. See the [two local benchmarks](../research/stage10/README.md).

## Stage 11 resource and completion checks

Before overlapping local analyses, the desktop samples CPU counters over
at least 100 ms alongside the memory probes. At 90% utilization or higher
it selects serial execution. For one-minute load between 1.25 and 2 times
the logical core count, overlap additionally requires measured utilization
below 65% and at least 2 GiB spare after the estimated model cost. The
normal path retains the 1 GiB allowance. Unknown utilization cannot unlock
the moderate-load exception. Memory pressure and engine state still gate
execution.

Three or more recent analyses with mean duration at least ten seconds or
at least half requiring review suppress overlap for that pair. Optional
delegation is withheld for simple first/last lookups and small collections
with expensive previous calls. Explicit delegation still honors the
existing approval, isolation and resource constraints. History is scoped
to a conversation.

For independent extraction, a simple unquoted three-column table with
unique identifiers, status and numeric measure can be projected to the
explicitly requested status. The parent and post-check retain the original
data. Unsupported layouts keep the existing input. This is a narrow
optimization, not a general CSV parser.

A read-only result eligible for automatic receipts is checked before
recording completion. A bare promise, a missing explicit CSV header,
a simple row width mismatch or a malformed explicit last-line label
can prompt up to two tool-free corrections within the existing step budget.
A corrective tool call is rejected. Existing write verification remains
separate. Semantic accuracy requires the independent source checks in the
[three-workload benchmark](../research/stage11/README.md).

## Regression tests

From the repository root, run the following commands.

```sh
pnpm --dir packages/agent-core test
pnpm --dir apps/desktop exec vitest run test/main/session-long-task.test.ts test/renderer/fold.test.ts
pnpm --dir packages/agent-core typecheck
pnpm --dir apps/desktop typecheck
```

The deterministic tests use scripted models. Real model selection of
delegation, timing and memory usage require separate on-device validation.

## Stage 12 local table processing

The desktop's automatic output checks enable a bounded table route. The
[desktop trial](../research/stage12/README.md) includes the supported Turkish
instruction. Substitute absolute quoted paths, a file count, CSV or XLSX,
the filter column and literal, group column and integer measure. Replace
“minimum ve maksimum değerleri farklı olan grupları” with “toplamları”
for per-group sums. Group keys sort in ascending ASCII order.

This route handles simple three-column data, up to 25 visible files and
50,000 rows within the tool and step limits. CSV values must be unquoted.
Excel input requires a single contiguous flat sheet without formulas.
Unsupported requests follow the existing agent flow. Once processing
begins, invalid data stops the task before writing. The normal file tools
handle approvals and undo. After saving, an independent sorted pass over
the selected observations checks the exact CSV read back from disk.
A failed readback leaves the output available for inspection.

For optional delegation, the desktop remembers the last successful cold
start of a local worker during this application session. When the same
worker is unloaded and took at least four seconds to start, small jobs
(fewer than 12 reads and under 4,800 characters) keep the main model.
Explicit delegation, a resident worker and unknown start times retain
the previous scheduling rules.

## Stage 13 deferred loading and larger tables

The desktop checks the table request before preparing a model. Refreshing
the provider list no longer warms the selected model. Explicit selection
still warms it and a normal chat prepares it on demand. A local table run
skips vision checks, model summaries and post-run model suggestions. It
leaves an already resident model alone. The first ordinary chat after
startup can take longer.

The [stage 13 trials](../research/stage13/README.md) show the supported
Turkish variants. The desktop assigns one step per requested file plus
four for listing, writing, verification and the answer. For up to 100 files
the controller records progress in batches of 28 receipts. Ordinary turns
keep the existing budget. The 50,000-row and file tool limits still apply.

CSV now accepts up to 64 columns, single-line quoted fields and doubled
quotes. Flat XLSX uses contiguous columns A through Z. Required headers
must be unique and present, with names matching the instruction exactly.
Numbers use a decimal point and up to six fractional digits. Integer
arithmetic on millionths preserves exact sums and range comparisons.

## Stage 14 parallel table reads

The desktop accepts up to 500 visible source files and 100,000 data rows
within the existing per-file and output limits. The larger listing is
requested only for jobs above 200 files. The controller admits reads in
order and rechecks permissions after releasing each group. Up to seven
CSV or two flat XLSX calls can be in flight. Scoped file descriptors keep
their identity checks. A failed group drains before the task exits. Only
a complete accumulation can lead to a write.

Source text is processed one group at a time. The accumulator keeps group
statistics and selected key/value pairs for independent verification.
History retains compact read receipts. One working progress event covers
up to 27 receipts. A crash can require rereading the uncheckpointed group.
Approval, mutation and readback boundaries retain normal checkpoints.
The session process updates task state incrementally.

Additional Turkish phrasing includes “dizinindeki”, “karşılaştır”,
“sütununa göre” and “geri okuyup doğrula”. An explicit request to use
a single model suppresses automatic delegation. Recent worker launch and
analysis times also inform whether to offer optional delegation.
See the [six desktop runs](../research/stage14/README.md).

## Stage 15

The bounded table route accepts up to 1,000 files and 150,000 rows.
The normal directory listing limit stays separate. Completed read handles
are retired while their replay IDs remain tracked. Source read events are
presented together, with a flush before approval and other control events.
Histories above 30 steps mount on expansion in viewport-dependent groups
of 12. The approval itself remains outside that history.

Explicit continuation of a stopped or interrupted read-only table run
rebuilds the aggregate from current sources. It cannot reuse an accepted
plan or a previous write. The session test interrupts at read 101, changes
the input and verifies a fresh approval, one write and the new total.

An explicit Turkish range-review suffix selects a two-pass review of the
verified CSV (up to 6,000 characters). The worker and main model run in
sequence without tools. The worker defaults to the main model when no
separate worker is configured. ID presence, first place and spread are
checked against local arithmetic. This does not validate arbitrary prose.
See [desktop measurements and limitations](../research/stage15/README.md).

## Stage 16

The local table route requires an exact file count and a complete listing.
The table-specific limit is 2,500 CSV or XLSX files and 350,000 input
rows. Ordinary listings still return up to 200 entries. Output readback
remains capped at 32,000 characters. Each source still needs authorization
and a successful receipt. The broker retains at most 2,560 consumed read
IDs while keeping its 512 active handle limit.

The session chooses read concurrency once per job based on available CPU,
reclaimable memory and memory pressure. The ceilings are seven CSV reads
and two workbook reads. Critical pressure or less than 512 MiB available
reduces the width to one. Warning pressure or less than 1 GiB caps it at
three. The operating system's free pages alone can understate available
memory on macOS.

A single latest recovery file under the application profile can hold up to
16 MiB of authorized CSV source data, including columns outside the query.
The data is base64 encoded, not encrypted. The file is created with mode
0600 on POSIX. It is cleared at write proposal, on normal completion or
when superseded by another table checkpoint. Entries older than 24 hours
are ignored and the expired file is removed on application startup.
Only complete CSV files up to 64 KiB each participate. Recovery is tied
to a session and task. The connector reopens the path for read access,
checks device, inode, size, mtime and ctime with nanosecond precision and
checks the version again before returning. Missing, changed or corrupt
entries use a fresh read. Filtering, aggregation, approval and readback
are repeated. No partial total or old write approval is restored.

A range review accepts bounded Turkish variations for a worker, the main
model or automatic selection. Explicit single-model reviews skip the
worker. Automatic review uses a configured separate model starting at 12
output groups when memory pressure permits. Explicit worker requests
retain the same-model fallback. For two distinct built-in models the cold
parent load is deferred until after verification and worker analysis.
The worker is released before parent preparation. This does not evict
an already resident main model. Other agent sessions and normal provider
routing retain their existing preparation path.

See [desktop evidence](../research/stage16/README.md).

## Stage 17

The table-specific limits are 5,000 files and 650,000 input rows. The
ordinary list stays at 200. The 512 live handle cap is unchanged and the
broker can remember 5,050 spent reads. The 32,000 character output and
6,000 character model review budgets remain in force. A full directory
listing is required. Truncated listings and mismatched counts fail.

A bounded Turkish planner also accepts separate filter, grouping and
aggregation clauses in variable order, followed by one explicit write
and verification clause. It lowers these into the existing validated
route. The new “karma” source admits CSV, XLSX, TXT, PDF and DOCX. Text
documents must contain a header and CSV rows in the same logical schema.
XLSX still requires a single contiguous sheet. The mixed route reads at
most two sources concurrently. Arbitrary prose, scanned PDFs and unsupported
instructions are outside the deterministic planner.

For automatic local range review the main model handles small results
(under 12 output groups) or elevated pressure. With a configured local
worker and a local parent, the candidate for up to 100 files is an
installed Gemma 3 1B. Above that it is Gemma 3 4B. Missing candidates
fall back to the configured worker. The main broker checks the active
automatic request and installed list. Explicit delegation and main-only
instructions keep their chosen route. Worker usage now records model ID,
the number of tied group IDs mentioned and whether the spread occurred.
These are coverage checks. They cannot establish that the worker ranked
each row correctly or exclude extra candidates.

Recovery uses authenticated AES-256-GCM records with a fresh nonce for
each entry. Session/task and file version are authenticated as associated
data. Older plaintext journals are removed on startup. The journal budget
is now 40 MiB. The encrypted journal uses a dedicated Vault key if
available. While locked, a random process key allows in-process recovery
without requesting unlock. A full restart in that case requires reading
sources again. A failed authentication is a cache miss. Authorization,
identity checks, recalculation, write approval and verification remain
mandatory.

See [desktop and recovery trials](../research/stage17/README.md).

## Stage 18

The bounded table route accepts up to 10,000 sources, 1,300,000 rows
and 64,000 output characters. Normal directory listing keeps its original
limit. The encrypted recovery cache has an 80 MiB budget. The concurrent
read limit and single output approval are unchanged.

The session store projects tasks from the new events since the last lookup.
A private checkpoint.reads file stores completed, controller-owned read
batches between atomic snapshots. Recovery accepts only contiguous batches
for the checkpoint and run. Approval, failure, write and verification
events still require full snapshots. A truncated tail can cause a reread.
The read log stores the same compact events as the session and is separate
from the encrypted source cache.

In automatic mixed review, when local Gemma 1B and 4B are available,
a failed 1B review or missing tie identifiers or spread triggers one
4B attempt. The parent reviews the verified CSV even when neither worker
produces usable notes. Explicit worker and single-model choices remain
unchanged. The coverage check alone cannot establish that a model's
reasoning is correct.

See [desktop trials](../research/stage18/README.md).

## Stage 19

Single-run table projections keep a call ID index on the current branch.
Older immutable snapshots rebuild the index on demand. A receipt lookup
checks the current run from the end of the list before searching older
runs. Renderer updates copy the steps array and replace the affected call.

In automatic mode a range review with more than 20 result groups and more
than four tied maxima goes directly to the parent. This heuristic targets
high tie counts where two worker attempts previously provided no usable
spread. Explicit delegation and single-model choices still take priority.
The threshold is a heuristic, not a guarantee of model quality.

The Turkish table route accepts PDF, Word/DOCX and Excel/XLSX in addition
to CSV and mixed inputs. PDF and Word need extractable delimited rows.
Excel needs one contiguous flat sheet without formulas. Non-CSV sources
use at most two concurrent reads. The optional sentence
“Uç değerlerin kaynak dosyalarını da belirt.” requests a minimum and
maximum source file per reported group in the completion message. Equal
values keep the first file in sorted order. The CSV schema is unchanged.
Web research continues through the existing browser tools.

See [desktop measurements](../research/stage19/README.md).

An initial mixed trial exposed a false positive when a model included both
winners plus a third, non-winning group. The parent now returns a delimited
spread and ordered IDs. Exact agreement is required. The displayed minimum
values and ordering come from the verified aggregation, with a visible
notice when the model result could not be confirmed.

## Stage 20

The existing output keeper bounds the visible portion of navigation,
search and page reads relative to the remaining context. Full outputs are
kept by the same archive when available. Session-local range reviews skip
one automatic attempt after two misses for the same parent/worker pair.
Explicit delegation remains available. Coverage of the expected identifiers
and spread is a routing signal. Final acceptance still requires the exact
ordered result.

The bounded source workflows in source-report.ts are opt-in through
complete Turkish instructions. Other requests retain normal planning.
Existing plan-first, unattended, attachment, source scope, resume, and
open-page constraints exclude these workflows. Every source and output
still uses the regular tool handler and its permission checks.

* Publication comparison reads two user-specified HTTPS URLs on research
  tabs, checks the reported URL and extracts title, month, year and abstract
  from JSON metadata or a page with an Abstract section. Only the titles
  and bounded extracts go to a tool-free summary call. Titles, dates and
  links are inserted from the source records. Model prose is not independently
  fact-checked at runtime.
* Local reporting takes two to six PDF/DOCX sources plus an XLSX workbook.
  The first matching sentence in each source is quoted. Each sheet must
  contain contiguous items, integer values and a terminal SUM over column
  B with a matching cached result. Formulas are never evaluated by a shell
  or script engine. Unsupported layouts stop before writing. WordCraft or
  GridCraft creates one new output. The saved content must match the
  expected evidence on readback.

See [measurements and limitations](../research/stage20/README.md).

## Stage 21

The UK energy route accepts one bounded Turkish request naming a PDF
directory, usage workbook, percentage reduction and two output paths. See
[the desktop benchmark](../research/stage21/README.md) for the measured request.
It inherits sourceResearch eligibility and requires both browser and file
tools. An open page, attachments, unattended execution, forced planning
or unsupported syntax leave the ordinary agent flow in charge.

The route compares twelve complete UTC calendar months, checks both meters
and recomputes cached SUM, MIN, MAX and AVERAGE results on each input sheet.
Invoices need a billing month, electricity and gas in whole kWh and an
unambiguous GBP total. Only a public price query leaves the local workflow.
Search results can select a dated Ofgem news URL. A quarterly Ofgem path
and fixed guide/table URLs provide bounded fallbacks. Validate final URLs,
period and four rates. Missing evidence or disagreement stops before writing.
Two Ofgem pages have one publisher and the report labels them accordingly.

Amounts use integer hundredths of a penny for rates. Round the monthly
benchmark to pence and compute annual savings before rounding, excluding
standing charges. Each output uses ordinary approval and a checked read.
The writes are separate. A rejected second write leaves the first file intact.

RFC summaries check acronyms and numeric tokens per publication with one
retry. This guard does not establish semantic entailment. Automatic range
reviews rank existing local candidates by session misses. A candidate must
supply every winning ID and the spread without extra tokens. Explicit
worker selection and the deterministic CSV check remain in force.

## Stage 22

The existing energy and document plans still run first. A clause parser
also accepts reordered Turkish study instructions with quoted local
paths. It requires all task roles and rejects unrecognized clauses,
duplicate outputs and overlapping input and output paths. Only complete
plans with the required tools use this route. Other requests retain the
normal agent workflow.

* The domestic comparison accepts month names or MM/YYYY on statements,
  payment-first layouts and meter tables labelled in kWh. The complete
  twelve-month match and existing tariff checks still apply.
* Literature search sends the explicit topic to Crossref through the
  browser. Of the first 15 journal matches, select 2–6 distinct works with
  all topic terms in their title. Re-query selected DOIs, check title,
  year and citation count, and link each claim to its DOI. This is
  bibliographic evidence only.
* World Bank requests support two ISO3 codes, 2–10 years, and one of
  internet use, population or urban population share. Check each country
  and year once, reject missing numbers, and fetch the endpoint year
  again. Compute deltas before rounding.
* The common Excel and Word writer checks each cell, chart series,
  category range and text. Each file has its own normal approval.
  Failure after one successful write can leave that verified file.
* Automatic table analysis skips speculative workers when more than
  four winners all have compound numeric IDs. The explicit worker
  option still takes precedence.

See [the UI trials and sample instructions](../research/stage22/README.md).

## Stage 23

For a read-only analysis, start the Turkish request with `Planla ve uygula.`
and end with `Sonucu sadece sohbette göster.` Quote one to four explicit
absolute file paths or HTTPS URLs. The question between them is free form.
Existing table and research routes take precedence. Active-page, attachment,
unattended, resume and planning preferences retain their existing routing.

* For CSV or flat XLSX, the configured model receives the question and
  column names with source aliases. It composes at most ten operations.
  A local interpreter handles many-to-one joins, filters, derived columns,
  grouped aggregates, ordering and a bounded result. Arithmetic uses six
  decimal places. The UI displays the applied operations with the answer.
  Unknown operations, missing keys, zero denominators, duplicate right keys,
  unsupported cells and results above 50 rows are rejected.
* For text, Markdown, readable PDF, DOCX or web pages, the model proposes
  subquestions and terms. The reader prioritizes abstracts and matching
  sentences within the context budget. The model selects numbered passages,
  and the reader retrieves the quoted text. Require a short exact excerpt from
  each normalized source and check reported numbers and magnitudes.
  Matching domains or values alone cannot establish publisher independence,
  correct attribution, completeness or semantic agreement.
* The agent opens only the explicitly supplied sources via normal tools.
  Model calls have no tools. One retry can repair an invalid plan or response
  without repeating the reads. Generated instructions never authorize writes.
  Ordinary agent behavior still applies to requests outside this entry point.
* Large read bursts reuse the immutable timeline prefix, with full replay for
  out-of-window events. Automatic range review skips workers below 2 GiB of
  available memory and favors the smaller worker below 6 GiB. Explicit
  selection is unchanged. Language checks target common untranslated
  English words. Publication retries preserve previously accepted lines.

See [desktop measurements and evidence](../research/stage23/README.md).

## Stage 24

Natural Turkish analysis requests can use one to four explicit local paths or
HTTPS URLs. Quote paths containing spaces. Existing report, table, approval
and ordinary conversation routes retain priority. The Stage 23 explicit
form remains supported. For example, `"/tmp/sales.csv" verisinde bölge
başına toplam satışı hesapla ve azalan sırada listele.`

For comparisons involving supported units (light-years, solar masses, km,
kg, litres and kWh), look for literal measurements in each source. Present
each source separately to the selected local extraction model, without
tools. A model may select passage numbers only. The reader takes the value
and unit from the source and compares integer-scaled quantities, including
thousands, millions and billions. Unsupported units or incomplete coverage
use the existing prose path. Multiple different values in one source stop
the numeric comparison. Single-value fallback is disclosed in the answer.
Matching numbers alone do not prove that the subjects, dates, methods or
publishers are independent or equivalent.

With a configured Vunemi local worker, defer the local parent until a
parent call is needed. Worker-only runs keep the topic prompt and skip
background model proposals if the parent is unavailable. The existing
model remains the default when no worker is selected.

See [the desktop test report](../research/stage24/README.md).

## Stage 25. Optional automatic local workers

The subagent setting `auto-local` is opt-in. The default still follows the
main model. A fixed subagent selection keeps its existing behavior. With a
local parent, the app considers installed Gemma 3 workers for bounded analyses.
It can try 1B then 4B for measurement matching, or 4B for a single table.
Multi-table planning and prose use the parent. Deterministic file processing
still bypasses inference. Mixed table reviews retain their existing eligibility
and resource checks.

The broker checks the active task, allowed model and empty tool list. Workers
receive prepared inputs. Failed selections or plans can be retried on the same
inputs without repeating reads. Usage events identify the model for analysis
calls while keeping child context accounting separate. Model selection does
not grant file or web permissions. See the [desktop runs](../research/stage25/README.md).

## Stage 26. Local routing history and large table progress

In automatic local mode the desktop keeps up to 64 route records in
`local-routing.json` in the application profile. Each key describes a parent,
worker, task class and source count. A record contains up to three completion
durations and fallback flags plus a retry counter. It contains no input paths,
cell contents or prompt text. Missing or invalid history starts cold.

Two observed worker-to-parent fallbacks among the last three completed
analyses skip delegation for four matching successful parent runs. The next
run can try the worker again. Duration is diagnostic. Worker output still has
to pass the normal plan and evidence checks. A shortcut cannot select a new
model or grant tools. Manual settings do not consume the cooldown.

From table step 500, the main process forwards read progress in groups of up
to 128 events or 24 ms per renderer. It records events before grouping them.
Non-read events, including failures and approvals, flush pending progress in
order. The preload restores individual events for existing listeners.

[Desktop measurements and verification](../research/stage26/README.md)

## Stage 27. Local routing costs and verified numeric reviews

In automatic local mode, per-route history retains up to four durations for
completed direct parent runs. The next worker probe can re-enter the four-run
cooldown after one fallback when at least two direct runs are available and
the elapsed time exceeds the direct mean by both 25% and one second.
A slow accepted result alone does not count as a fallback. A pressure warning
or less than 6 GiB available prevents an optional second worker load and can
skip a recently unsuccessful 4B route. Existing manual selections are retained.
The duration includes task execution and does not measure inference alone.

For automatic mixed table reviews the model receives row numbers and exact
spreads in minimum-then-ID order. The application maps the returned indices
back to the verified rows. The original independent ordering, tie and spread
checks still gate acceptance. Neither model output nor malformed JSON can
change the CSV. Readback identity errors distinguish short reads, size,
modification time, metadata and path changes.

The renderer uses a private operation array per read batch. Each updated
operation is copied before mutation, preserving previous task snapshots.
Source navigation and DOI confirmation remain separate; the first registry
read counts toward spacing the two requests.

[UI measurements and verification](../research/stage27/README.md)

## Stage 28

Automatic local routing sends explicit multi-measure group requests directly
to the parent. For an unranked request with different aggregate functions the
planner can return a single group step with up to seven metrics. Each metric
has a function, a source field (optional for count) and a unique output alias.
The result must include the group key and the requested functions. Validation
checks the plan shape and output coverage. Field choice still depends on the
model. The legacy single-measure format and manual model settings remain
available.

A run-local reducer can reuse private read operations. Published session
views start a new ownership scope for each batch. Never share a reducer across
runs or retain its intermediate results as snapshots.

For small table CSV reads, an isolated change in the metadata timestamp
requires a fresh open and byte comparison. File identity, permissions,
ownership, link count, size, modification time, read scope and the final
path check still apply. A failed recheck aborts the read without a second
write.

[UI measurements and verification](../research/stage28/README.md)

## Stage 29

Only explicit research navigations to HTTPS pages without a query, fragment
or recognized signed-in site use an 18-second driver navigation deadline.
After a timeout the controller verifies that the original run still owns
the open tab exclusively and opens one fresh background tab. Both tabs
remain subject to ordinary run cleanup and handoff. Cancellation, a user
adopting the tab, an ordinary network error or another timeout cannot trigger
a further attempt. This bounds navigation, not the whole research task.

With automatic local selection a bounded automatic range review can use an
installed 1B reviewer below 6 GiB of available memory. The existing stricter
main-only conditions take precedence. Constrained local analysis can delay
parent model preparation until inference is needed. Grid planning keeps its
existing model eligibility and supports ranked groups with multiple measures.

While the OS reports normal pressure, at least eight cores and 8 GiB of
headroom permit three concurrent mixed-document or PDF reads. At ten cores
and 12 GiB the PDF-only maximum is four. Admission remains serial per file.
Small concurrent macOS PDF reads from one run may share a PDFKit process.
Mixed tasks schedule PDFs next to one another, and ties cite the earliest
filename irrespective of read order. A change between CSV descriptor and path
checks requires the same regular file and a consistent second fingerprint.
Metadata drift still requires fresh bytes and the original access checks.

[UI measurements, early runs and checks](../research/stage29/README.md)

## Stage 30

Automatic local analysis can route a single explicit filtered sum to a worker
using a compact field proposal. The host checks the literal, fields and sort
direction before constructing the existing read-only plan. Mismatches escalate
to the parent. Other calculations still use the standard planner.

For narrative findings a separate inference reviews the draft with the same
source passages and no tools. Existing evidence checks run again. An explicit
approval decision or direction on a route can trigger further checks when
requested. This uses the same model and cannot guarantee factual correctness.
Technical publication summaries keep the validated original line when the
proposed edit fails the publication checks.

[Desktop trials, model routing, earlier attempts and checks](../research/stage30/README.md)

## Stage 31

For a narrowly phrased sum and mean of the same column, the local worker
proposes the grouping, field, order metric and direction. The host checks all
four against the request and schema and executes the existing decimal operations.
Other multi-metric plans retain the parent path.

In automatic mode two short local texts can receive a separate 4B review.
The reviewer may only endorse a verified draft. Incomplete or negative decisions
go to the parent editor. Numeric, time, audience and approval signals restrict
this path. A literal extract whose conclusion repeats a finding can skip the
review under the same low-risk checks. These heuristics do not prove entailment.

[Desktop comparisons, initial attempts and source checks](../research/stage31/README.md)

## Stage 32

Automatic local analysis can retain a small worker for up to 15 seconds after
success if the main server is absent. Normal pressure and at least 8 GiB of
available memory are required at settlement and checked again on reuse. A
different worker or a parent load releases the retained child. Manual selection
and interrupted runs still use the normal cleanup path.

With a large selected parent already loaded, grid planning can reuse it and
avoid expanding an adequate context for a short schema request. Ordinary chat
still retries a larger window. A dependent compact verdict uses the loaded
parent when another server is too expensive. Independent parallel tasks retain
the CPU and memory checks and reserve additional headroom beside large weights.

[UI trials, separate lifecycle measurements and quality checks](../research/stage32/README.md)

## Stage 33

Bounded single-table totals with an average now have their own local routing
history (`sum-avg`). A failed attempt on an average alone cannot suppress the
small worker on a paired query. Existing mean history stays in place. The new
bucket starts empty and contains no file paths or column names.

The worker reads the sort metric from the ordering clause. The parser still
requires exact agreement on both fields, direction and metric before executing
the plan. Unsupported operations keep their existing parent route. The Turkish
text editor now checks the function of objects and their materials in context.
Source and quotation checks still apply.

[UI comparison and checks](../research/stage33/README.md)

The worker can copy the exact Turkish sort and direction words or use the
previous normalized values. Both representations must match the ordering
clause. Invalid proposals go directly to the parent. Object-specific editing
applies only to short comparisons.

## Stage 34

For automatic local analysis, a single two-column grid with an explicit
group, common operand, total, mean and sort clause can run without inference.
The existing read authorization, row checks, decimal arithmetic and output
limits still apply. Model preparation is deferred until a planner is needed.
Other schemas, manual selection and more complex requests keep their prior
planning paths.

The optional run.finished gridPlan field marks direct execution and up to two
worker rejection codes. These codes describe the failed check without saving
a prompt, a cell or a model response. Duration rankings by grouped average
explicitly request a final sort on the average alias.

[Targeted checks](../research/stage34/README.md)
