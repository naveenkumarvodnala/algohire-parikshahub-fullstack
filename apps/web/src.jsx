import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OperatorDesk, operatorJson, submitDemoKey, uploadSyntheticSheet } from './operator.jsx';
import './style.css';

const districts = ['North', 'South', 'West'];
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function applicationReference(id) {
  let value = BigInt('0x' + id.replaceAll('-', ''));
  let encoded = '';
  for (let index = 0; index < 26; index++) {
    encoded = alphabet[Number(value & 31n)] + encoded;
    value >>= 5n;
  }
  return 'PH-' + encoded.match(/.{1,5}/g).join('-');
}

function candidateId(reference) {
  const input = reference.trim();
  if (uuidPattern.test(input)) return input.toLowerCase();
  const encoded = input.toUpperCase().replace(/^PH-/, '').replaceAll('-', '').replaceAll(' ', '');
  if (encoded.length !== 26 || ![...encoded].every(character => alphabet.includes(character))) return null;
  let value = 0n;
  for (const character of encoded) value = (value << 5n) | BigInt(alphabet.indexOf(character));
  if (value >> 128n) return null;
  const hex = value.toString(16).padStart(32, '0');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

async function api(path, options, base = '/api') {
  let response;
  try {
    response = await fetch(base + path, { ...options, signal: AbortSignal.timeout(30000) });
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? 'The request timed out. Try again.' : 'Unable to reach the portal. Try again.');
  }
  if (response.ok) return response;
  if (response.status === 403) throw new Error('The application reference and private access key did not match.');
  const problem = await response.json().catch(() => null);
  throw new Error(response.status < 500 && typeof problem?.error === 'string'
    ? problem.error : 'The portal could not complete your request. Try again.');
}

const access = secret => ({ headers: { authorization: `Bearer ${secret}` } });
const operatorRequest = (path, options) => api(path, options, '/ops-api');

function Feedback({ busy, message, error }) {
  return <>
    <div className={busy || message ? 'feedback' : undefined} role="status">
      {busy && <span className="spinner" aria-hidden="true" />}
      {busy || message}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

function App() {
  const [reference, setReference] = useState('');
  const [key, setKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [data, setData] = useState(null);
  const [applyState, setApplyState] = useState({});
  const [lookupState, setLookupState] = useState({});
  const [downloadState, setDownloadState] = useState({});
  const [copyMessage, setCopyMessage] = useState('');
  const [operator, setOperator] = useState(null);
  const [manual, setManual] = useState(false);
  const [demoState, setDemoState] = useState({});
  const [demoData, setDemoData] = useState(null);
  const locked = Boolean(applyState.busy || lookupState.busy || demoState.busy);

  async function runReviewerDemo() {
    setDemoData(null);
    setDownloadState({});
    setDemoState({ busy: 'Creating a sample application…' });
    try {
      const exam = `reviewer-${crypto.randomUUID()}`;
      const examPath = `/exams/${exam}`;
      const response = await api('/candidates', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Demo Candidate', exam, dob: '2000-01-01', preferences: districts, waived: true }),
      });
      const { id, token: secret } = await response.json();
      setDemoState({ busy: 'Assigning a seat and queueing the admit card…' });
      await operatorJson(operatorRequest, examPath + '/centres', 'POST', {
        id: 'NORTH-01', district: 'North', shift: 1, counts: [1, 0, 0, 0],
      });
      const assignment = await operatorJson(operatorRequest, examPath + '/allocate', 'POST');
      if (assignment.assigned !== 1) throw new Error('The demo seat could not be assigned. Try running the demo again.');
      await operatorJson(operatorRequest, examPath + '/cards', 'POST');

      setDemoState({ busy: 'Uploading the sample answer sheet and starting scoring…' });
      const sheet = Array.from({ length: 150 }, (_, index) => index < 4 ? 'A' : null);
      await uploadSyntheticSheet(operatorRequest, exam, id, sheet);
      await submitDemoKey(operatorRequest, examPath, Array.from({ length: 150 }, () => ['A']), 1, 'Reviewer demo result');

      setDemoState({ busy: 'Waiting for the admit card and published result…' });
      const read = async route => (await api(`/${route}/${id}`, access(secret))).json();
      const allocation = await read('allocations');
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        const [card, results] = await Promise.all([read('cards'), read('results')]);
        if (card.status === 'failed') throw new Error('Admit card generation failed. Try the demo again.');
        if (allocation && card.status === 'completed' && results.length > 0) {
          setDemoData({ id, secret, allocation, card, results });
          setDemoState({ message: 'Demo complete. Your seat, admit card, and result are ready.' });
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 750));
      }
      throw new Error('The workers did not finish within 45 seconds. Run the demo again to try a fresh sample.');
    } catch (error) {
      setDemoState({ error: error.message });
    }
  }

  async function apply(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const preferences = ['first', 'second', 'third'].map(name => form.get(name));
    if (new Set(preferences).size !== 3) {
      setApplyState({ error: 'Choose a different district for each preference.' });
      return;
    }
    setApplyState({ busy: 'Submitting your application…' });
    try {
      const response = await api('/candidates', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name').trim(), exam: form.get('exam').trim(), dob: form.get('dob'),
          preferences, accessibility: Number(form.get('accessibility')), waived: form.has('waived'),
        }),
      });
      const candidate = await response.json();
      const issued = { reference: applicationReference(candidate.id), key: candidate.token, exam: form.get('exam').trim() };
      setReceipt(issued);
      setReference(issued.reference);
      setKey(issued.key);
      setShowKey(false);
      setData(null);
      setLookupState({});
      setDownloadState({});
      setCopyMessage('');
      setApplyState({ message: 'Application submitted. Save the credentials below.' });
    } catch (error) {
      setApplyState({ error: error.message });
    }
  }

  async function lookup(event) {
    event.preventDefault();
    const id = candidateId(reference);
    const secret = key.trim();
    setData(null);
    setDownloadState({});
    if (!id || !/^[a-f0-9]{64}$/.test(secret)) {
      setLookupState({ error: 'Enter your full application reference and private access key.' });
      return;
    }

    setLookupState({ busy: 'Checking seat allocation, admit card, and results…' });
    let settledCount = 0;
    const requests = ['allocations', 'cards', 'results'].map(async route => {
      try {
        const response = await api(`/${route}/${id}`, access(secret));
        return await response.json();
      } finally {
        settledCount++;
        if (settledCount < 3) setLookupState({ busy: `Checking candidate status… ${settledCount} of 3 requests finished.` });
      }
    });
    const outcomes = await Promise.allSettled(requests);
    const failure = outcomes.find(outcome => outcome.status === 'rejected');
    if (failure) {
      setLookupState({ error: failure.reason.message });
      return;
    }
    const [allocation, card, results] = outcomes.map(outcome => outcome.value);
    setData({ id, secret, allocation, card, results });
    setLookupState({ message: 'Candidate status is up to date.' });
  }

  async function download(record) {
    setDownloadState({ id: record.id, busy: 'Retrieving your admit card PDF…' });
    try {
      const response = await api(`/cards/${record.id}/pdf`, access(record.secret));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `ParikshaHub-${applicationReference(record.id)}-Admit-Card.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDownloadState({ id: record.id, message: 'Admit card download started.' });
    } catch (error) {
      setDownloadState({ id: record.id, error: error.message });
    }
  }

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyMessage(`${label} copied.`);
    } catch {
      setCopyMessage('Copy failed. Select the value and copy it manually.');
    }
  }

  function editCredentials(setter, value) {
    setter(value);
    setData(null);
    setLookupState({});
    setDownloadState({});
  }

  const summary = data => data && <div className="candidate-summary">
    <div className="summary-item">
      <h3>Seat allocation</h3>
      <p>{data.allocation ? `${data.allocation.centre_id} · Shift ${data.allocation.shift} · Seat ${data.allocation.seat_no}` : 'Seat assignment pending'}</p>
    </div>
    <div className="summary-item">
      <h3>Admit card</h3>
      <p>{{ completed: 'Ready to download', queued: 'Being prepared', failed: 'Generation failed', not_requested: 'Issuance pending' }[data.card.status] ?? data.card.status}</p>
      {data.card.status === 'completed' && <button type="button" className="secondary" disabled={locked || Boolean(downloadState.busy)} onClick={() => download(data)}>Download PDF</button>}
      <Feedback {...(downloadState.id === data.id ? downloadState : {})} />
    </div>
    <div className="summary-item">
      <h3>Results</h3>
      {data.results.length === 0 && <p>No published results.</p>}
      {[...data.results].reverse().map(result => <article key={result.version}>
        <strong>Revision {result.version} · Rank {result.rank}</strong>
        <p>Raw score {result.raw} · Normalised score {result.normalized}</p>
        <p>{result.reason}</p>
        <details><summary>Marks by question</summary><ol>{result.marks.map((mark, index) => <li key={index}>{mark}</li>)}</ol></details>
      </article>)}
    </div>
  </div>;

  return <>
    <header className="topbar">
      <div className="shell topbar-inner">
        <a href="#" className="brand"><span className="brand-mark" aria-hidden="true">PH</span>ParikshaHub</a>
        <nav aria-label="Candidate services">
          {operator ? <button type="button" className="nav-button" onClick={() => setOperator(null)}>Candidate portal</button> : <>
            {manual && <button type="button" className="nav-button" disabled={locked} onClick={() => setOperator({})}>Demo operator</button>}
            <button type="button" className="nav-button" aria-expanded={manual} aria-controls="application-tools" disabled={locked || Boolean(downloadState.busy)} onClick={() => { setManual(!manual); setDownloadState({}); }}>{manual ? 'Hide application tools' : 'Application & status'}</button>
          </>}
        </nav>
      </div>
    </header>
    <main className="shell">
      {operator ? <OperatorDesk initial={operator} resolveCandidate={candidateId} Feedback={Feedback}
        request={operatorRequest} /> : <>
      <div className="hero">
        <p className="eyebrow">Recruitment examinations</p>
        <h1>Candidate portal</h1>
        <p>Apply for an exam, check your application status, or try the full journey with a sample application.</p>
        <button type="button" className="hero-action" disabled={locked || Boolean(downloadState.busy)} onClick={runReviewerDemo}>{demoState.busy ? 'Running demo…' : 'Run reviewer demo'}</button>
      </div>
      <div className="reviewer-result">
        <Feedback {...demoState} />
        {demoState.message && demoData && <section className="panel" aria-labelledby="reviewer-result-title">
          <div className="panel-heading"><h2 id="reviewer-result-title">Sample application</h2><p>{applicationReference(demoData.id)}</p></div>
          {summary(demoData)}
        </section>}
      </div>
      <div className="panels" id="application-tools" hidden={!manual}>
        <section id="application" className="panel" aria-labelledby="apply-title">
          <div className="panel-heading">
            <h2 id="apply-title">New application</h2>
            <p>Enter your details and rank three preferred districts.</p>
          </div>
          <form onSubmit={apply} aria-busy={Boolean(applyState.busy)}>
            <fieldset disabled={locked || Boolean(downloadState.busy)}>
              <legend>Candidate details</legend>
              <label>Full name<input name="name" autoComplete="name" required maxLength={200} placeholder="As shown on your ID" /></label>
              <div className="fields two">
                <label>Exam ID<input name="exam" defaultValue="demo" required maxLength={100} /></label>
                <label>Date of birth<input name="dob" type="date" autoComplete="bday" required /></label>
              </div>
            </fieldset>
            <fieldset disabled={locked || Boolean(downloadState.busy)}>
              <legend>Exam preferences</legend>
              <div className="fields three">
                {['first', 'second', 'third'].map((name, index) => <label key={name}>District {index + 1}
                  <select name={name} defaultValue={districts[index]}>{districts.map(district => <option key={district}>{district}</option>)}</select>
                </label>)}
              </div>
              <label>Accessibility support<select name="accessibility">
                <option value="0">No support needed</option>
                <option value="1">Ground floor</option>
                <option value="2">Scribe</option>
                <option value="3">Ground floor and scribe</option>
              </select></label>
              <label className="check"><input type="checkbox" name="waived" /> Apply fee waiver (demo)</label>
            </fieldset>
            <button type="submit" disabled={locked || Boolean(downloadState.busy)}>{applyState.busy ? 'Submitting…' : 'Submit application'}</button>
          </form>
          <Feedback {...applyState} />
          {receipt && <div className="receipt">
            <h3>Application details</h3>
            <p>Exam {receipt.exam}. Save both credentials for your next visit.</p>
            <div className="receipt-row">
              <div><span>Application reference</span><code>{receipt.reference}</code></div>
              <button type="button" className="secondary" onClick={() => copy(receipt.reference, 'Application reference')}>Copy reference</button>
            </div>
            <div className="receipt-row">
              <div><span>Private access key</span><small>Keep this key private.</small></div>
              <button type="button" className="secondary" onClick={() => copy(receipt.key, 'Private access key')}>Copy key</button>
            </div>
            <Feedback message={copyMessage} />
            <button type="button" className="secondary operator-shortcut" onClick={() => setOperator({ exam: receipt.exam, reference: receipt.reference })}>Process this demo application</button>
          </div>}
        </section>
        <section id="status" className="panel status-panel" aria-labelledby="status-title">
          <div className="panel-heading">
            <h2 id="status-title">Check application status</h2>
            <p>Use the reference and private key issued with your application.</p>
          </div>
          <form onSubmit={lookup} aria-busy={Boolean(lookupState.busy)}>
            <label>Application reference<input required value={reference} autoCapitalize="characters" spellCheck={false} placeholder="PH-…" disabled={locked || Boolean(downloadState.busy)} onChange={event => editCredentials(setReference, event.target.value)} /></label>
            <div className="key-field">
              <label htmlFor="access-key">Private access key</label>
              <div className="key-row">
                <input id="access-key" required type={showKey ? 'text' : 'password'} value={key} autoComplete="off" spellCheck={false} disabled={locked || Boolean(downloadState.busy)} onChange={event => editCredentials(setKey, event.target.value)} />
                <button type="button" className="secondary" onClick={() => setShowKey(!showKey)} aria-controls="access-key">{showKey ? 'Hide key' : 'Show key'}</button>
              </div>
              <small>Treat this key like a password.</small>
            </div>
            <button type="submit" disabled={locked || Boolean(downloadState.busy)}>{lookupState.busy ? 'Checking status…' : 'Check status'}</button>
          </form>
          <Feedback {...lookupState} />
          {manual && summary(data)}
        </section>
      </div>
      </>}
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
