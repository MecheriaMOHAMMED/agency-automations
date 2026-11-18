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

const Item = (props: { item: DigestItem }) => (
  <li class="alert-row">
    <div class="alert-meta">
      <span class="label">{props.item.category}</span>
      <span class={props.item.severity === 'high' ? 'sev high' : 'sev'}>{props.item.severity === 'high' ? 'High' : 'Medium'}</span>
      <span class="alert-id">{props.item.alertId}</span>
    </div>
    <p class="alert-subject">{props.item.subject}</p>
    <p class="muted alert-headline"><Figures text={props.item.headline} /></p>
  </li>
);

export const DigestView = (props: { digest: Digest }) => {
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
          <ul class="alerts">{g.items.map((i) => <Item item={i} />)}</ul>
        </section>
      ))}
      <div class="muted">{footerLines(d).map((l) => <p><Figures text={l} /></p>)}</div>
      {d.sample ? <p class="sample-tag">{SAMPLE_LABEL}</p> : null}
    </div>
  );
};
