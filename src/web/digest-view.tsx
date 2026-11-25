// The morning digest inside the app, from the same model as the text and Slack digests
// (src/digest/model.ts). Big numerals on top, then one ruled block per client. Each alert shows
// its severity (a word and a filled or empty square), the value against its limit, and a 14-day sparkline.
import {
  DID_NOT_RUN, failedLine, failedReason, footerLines, SAMPLE_LABEL, summaryLine, type Digest, type DigestItem,
} from '../digest/model.js';
import { sparkPaths, SPARK_DAYS, type Spark } from '../digest/spark.js';

// Money, percentages, decimals and counts, in thousands groups only.
const FIGURE = /(\$\d+(?:,\d{3})*(?:\.\d+)?|[+-]?\d+(?:,\d{3})*(?:\.\d+)?%?)/g;

/** Text with every figure in the mono accent style. */
export const Figures = (props: { text: string }) => (
  <>
    {props.text.split(FIGURE).map((part, i) => (i % 2 === 1 ? <span class="fig">{part}</span> : part))}
  </>
);

const Actions = (props: { id: string }) => (
  <div class="row-gap alert-actions">
    <form method="post" action={`/alerts/${props.id}/ack`}><button class="btn small-btn" type="submit">Acknowledge</button></form>
    <form method="post" action={`/alerts/${props.id}/snooze`} class="row-gap">
      <select name="days" aria-label="Snooze for" class="small-select">
        <option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option>
      </select>
      <button class="btn small-btn" type="submit">Snooze</button>
    </form>
  </div>
);

/** An alert's state now, which may have changed since the check ran (someone acknowledged it). */
export interface AlertState {
  status: 'open' | 'acknowledged' | 'snoozed' | 'resolved';
  snoozedUntil: string | null;
}

const StateLine = (props: { state: AlertState }) => (
  <p class="status alert-actions">
    <span class="dot on" aria-hidden="true" />
    {props.state.status === 'acknowledged' ? 'Acknowledged'
      : props.state.status === 'snoozed' ? `Snoozed through ${props.state.snoozedUntil}`
        : 'Resolved'}
  </p>
);

const W = 150;
const H = 40;

/** The trend line. Decorative: the value and limit next to it say the same in words. */
const Sparkline = (props: { spark: Spark }) => {
  const p = sparkPaths(props.spark, W, H);
  return (
    <div>
      <svg class="spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false">
        {p.threshold ? <path class="th" d={p.threshold} /> : null}
        {p.line ? <path class="ln" d={p.line} /> : null}
        {p.last ? <rect class="pt" x={p.last.x - 2.5} y={p.last.y - 2.5} width="5" height="5" /> : null}
      </svg>
      <div class="spark-cap">{props.spark.points.length === SPARK_DAYS ? `Last ${SPARK_DAYS} days` : 'This month'}</div>
    </div>
  );
};

const Item = (props: { item: DigestItem; actions?: boolean; state?: AlertState; spark?: Spark }) => {
  const high = props.item.severity === 'high';
  return (
    <li class="alert-row">
      <span class={high ? 'sev high' : 'sev'}>{high ? 'High' : 'Medium'}</span>
      <div class="alert-main">
        <div class="alert-meta">
          <span class="label">{props.item.category}</span>
          <span class="alert-id">{props.item.alertId}</span>
        </div>
        <p class="alert-subject">{props.item.subject}</p>
        <p class="muted alert-headline"><Figures text={props.item.headline} /></p>
      </div>
      {props.spark ? <div class="alert-value"><b>{props.spark.value}</b><span>{props.spark.limit}</span></div> : null}
      {props.spark ? <Sparkline spark={props.spark} /> : null}
      {props.actions && props.state && props.state.status !== 'open' ? <StateLine state={props.state} />
        : props.actions ? <Actions id={props.item.alertId} /> : null}
    </li>
  );
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

const Numeral = (props: { label: string; value: number; note?: string; keyStat?: boolean }) => (
  <div class={props.keyStat ? 'numeral key' : 'numeral'}>
    <div class="numeral-value">{pad2(props.value)}</div>
    <div class="numeral-label">{props.label}</div>
    {props.note ? <div class="numeral-note">{props.note}</div> : null}
  </div>
);

export const DigestView = (props: {
  digest: Digest; actions?: boolean; states?: Readonly<Record<string, AlertState>>; sparks?: Readonly<Record<string, Spark>>;
}) => {
  const d = props.digest;
  if (d.kind === 'did_not_run') {
    return (
      <div class="stack">
        <div class="notice" role="alert"><strong>{DID_NOT_RUN}</strong></div>
        {d.sample ? <p class="sample-tag">{SAMPLE_LABEL}</p> : null}
      </div>
    );
  }
  if (d.kind === 'all_clear') {
    return (
      <div class="stack">
        <div class="numerals">
          <Numeral label="Alerts" value={0} keyStat />
          <Numeral label="Clear" value={d.accounts} note="every account" />
          <Numeral label="Checked" value={d.accounts} />
          <Numeral label="Not checked" value={0} />
        </div>
        <p class="summary"><Figures text={`Morning check · ${summaryLine(d)}`} /></p>
        {d.sample ? <p class="sample-tag">{SAMPLE_LABEL}</p> : null}
      </div>
    );
  }
  const failed = failedLine(d);
  return (
    <div class="stack">
      {failed ? (
        <div class="notice" role="alert">
          <strong>{failed}</strong>
          {d.failed.map((f) => <span>{failedReason(f)}</span>)}
        </div>
      ) : null}
      <div class="numerals">
        <Numeral label="Alerts" value={d.alertCount} note={`across ${d.groups.length} account${d.groups.length === 1 ? '' : 's'}`} keyStat />
        <Numeral label="Clear" value={d.clearCount} note="nothing to do" />
        <Numeral label="Checked" value={d.accounts} note="accounts" />
        {d.failed.length > 0
          ? <Numeral label="Not checked" value={d.failed.length} note="see the notice above" />
          : <Numeral label="Hidden" value={d.suppressedCount} note="acknowledged or snoozed" />}
      </div>
      <p class="summary"><Figures text={`Morning check · ${summaryLine(d)}`} /></p>
      {d.sample ? <p class="sample-tag">{SAMPLE_LABEL}</p> : null}
      {d.groups.map((g) => (
        <section class="client-block" aria-label={g.clientName}>
          <div class="client-head">
            <h2>{g.clientName}</h2>
            <span class="kicker">{pad2(g.items.length)} alert{g.items.length === 1 ? '' : 's'}</span>
          </div>
          <ul class="alerts">
            {g.items.map((i) => <Item item={i} actions={props.actions} state={props.states?.[i.alertId]} spark={props.sparks?.[i.alertId]} />)}
          </ul>
        </section>
      ))}
      <div class="muted digest-foot">{footerLines(d).map((l) => <p><Figures text={l} /></p>)}</div>
    </div>
  );
};
