// The morning digest inside the app, from the same model as the text and Slack digests
// (src/digest/model.ts), styled with the app tokens. Severity is a word, not a colour.
import {
  DID_NOT_RUN, failedLine, failedReason, footerLines, SAMPLE_LABEL, summaryLine, type Digest, type DigestItem,
} from '../digest/model.js';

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
    {props.state.status === 'acknowledged' ? 'Acknowledged. Hidden while it keeps firing.'
      : props.state.status === 'snoozed' ? `Snoozed through ${props.state.snoozedUntil}.`
        : 'Resolved. The rule stopped firing.'}
  </p>
);

const Item = (props: { item: DigestItem; actions?: boolean; state?: AlertState }) => (
  <li class="alert-row">
    <div class="alert-meta">
      <span class="label">{props.item.category}</span>
      <span class={props.item.severity === 'high' ? 'sev high' : 'sev'}>{props.item.severity === 'high' ? 'High' : 'Medium'}</span>
      <span class="alert-id">{props.item.alertId}</span>
    </div>
    <p class="alert-subject">{props.item.subject}</p>
    <p class="muted alert-headline"><Figures text={props.item.headline} /></p>
    {props.actions && props.state && props.state.status !== 'open' ? <StateLine state={props.state} />
      : props.actions ? <Actions id={props.item.alertId} /> : null}
  </li>
);

export const DigestView = (props: { digest: Digest; actions?: boolean; states?: Readonly<Record<string, AlertState>> }) => {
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
      <p class="summary"><Figures text={`Morning check · ${summaryLine(d)}`} /></p>
      {d.groups.map((g) => (
        <section class="card" aria-label={g.clientName}>
          <h2>{g.clientName}</h2>
          <ul class="alerts">{g.items.map((i) => <Item item={i} actions={props.actions} state={props.states?.[i.alertId]} />)}</ul>
        </section>
      ))}
      <div class="muted">{footerLines(d).map((l) => <p><Figures text={l} /></p>)}</div>
      {d.sample ? <p class="sample-tag">{SAMPLE_LABEL}</p> : null}
    </div>
  );
};
