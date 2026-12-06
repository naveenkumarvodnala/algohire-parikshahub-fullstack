import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OperatorDesk, operatorJson, submitDemoKey, uploadSyntheticSheet } from './operator.jsx';
import { CandidateCards, CandidateDashboard, DemoProgress, Field, demoSteps } from './portal-views.jsx';
import '@fontsource-variable/inter/wght.css';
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

async function waitForDemoResult(read, stalledMessage) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 750));
  }
  throw new Error(stalledMessage);
}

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
  const [showReceiptKey, setShowReceiptKey] = useState(false);
  const [data, setData] = useState(null);
  const [applyState, setApplyState] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [lookupState, setLookupState] = useState({});
  const [lookupErrors, setLookupErrors] = useState({});
  const [downloadState, setDownloadState] = useState({});
  const [copyMessage, setCopyMessage] = useState('');
  const [operator, setOperator] = useState(null);
  const [candidatePanel, setCandidatePanel] = useState(null);
  const [demoState, setDemoState] = useState({});
  const [demoData, setDemoData] = useState(null);
  const mobileMenu = useRef(null);
  const keyAttempts = useRef(new Map());
  const locked = Boolean(applyState.busy || lookupState.busy || demoState.busy);
  const controlsBusy = locked || Boolean(downloadState.busy);

  function focusSection(id) {
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  function openCandidatePanel(panel) {
    if (mobileMenu.current) mobileMenu.current.open = false;
    setShowKey(false);
    setShowReceiptKey(false);
    setOperator(null);
    setCandidatePanel(panel);
    focusSection({ apply: 'apply-title', status: 'status-title', sample: 'reviewer-result-title', help: 'help-title' }[panel] ?? 'portal-title');
  }

  function checkReceipt() {
    setReference(receipt.reference);
    setKey(receipt.key);
    setLookupState({});
    setLookupErrors({});
    setData(null);
    setDownloadState({});
    openCandidatePanel('status');
  }

  function showDemoStage(stage, busy = demoSteps[stage] + '…') {
    setDemoState({ stage, busy });
  }

  async function runReviewerDemo() {
    if (candidatePanel !== 'sample') openCandidatePanel('sample');
    setDemoData(null);
    setDownloadState({});
    showDemoStage(0);
    try {
      const exam = `reviewer-${crypto.randomUUID()}`;
      const examPath = `/exams/${exam}`;
      const response = await api('/candidates', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Demo Candidate', exam, dob: '2000-01-01', preferences: districts, waived: true }),
      });
      const { id, token: secret } = await response.json();
      const read = async route => (await api(`/${route}/${id}`, access(secret))).json();
      showDemoStage(1);
      await operatorJson(operatorRequest, examPath + '/centres', 'POST', {
        id: 'NORTH-01', district: 'North', shift: 1, counts: [1, 0, 0, 0],
      });
      const assignment = await operatorJson(operatorRequest, examPath + '/allocate', 'POST');
      if (assignment.assigned !== 1) throw new Error('The demo seat could not be assigned. Try running the demo again.');
      showDemoStage(2);
      await operatorJson(operatorRequest, examPath + '/cards', 'POST');
      const card = await waitForDemoResult(async () => {
        const current = await read('cards');
        if (current.status === 'failed') throw new Error('The sample admit card could not be generated. Try again with a fresh sample.');
        return current.status === 'completed' ? current : null;
      }, 'The sample admit card is taking longer than expected. Try again with a fresh sample.');

      showDemoStage(3);
      const sheet = Array.from({ length: 150 }, (_, index) => index < 4 ? 'A' : null);
      await uploadSyntheticSheet(operatorRequest, exam, id, sheet);
      showDemoStage(4);
      await submitDemoKey(operatorRequest, examPath, Array.from({ length: 150 }, () => ['A']), 1, 'Reviewer demo result');

      const results = await waitForDemoResult(async () => {
        const published = await read('results');
        return published.length ? published : null;
      }, 'The sample result has not been published yet. Try again with a fresh sample.');
      showDemoStage(5);
      const allocation = await read('allocations');
      if (!allocation) throw new Error('The sample centre assignment could not be loaded. Try again with a fresh sample.');
      setDemoData({ id, secret, allocation, card, results });
      setDemoState({ stage: demoSteps.length, message: 'Sample examination complete. Your centre, admit card, and results are ready.' });
      focusSection('portal-title');
    } catch (error) {
      setDemoState(previous => ({ stage: previous.stage, error: error.message }));
    }
  }

  async function apply(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = form.get('name').trim();
    const exam = form.get('exam').trim();
    const dob = form.get('dob');
    const preferences = ['first', 'second', 'third'].map(name => form.get(name));
    const errors = {};
    if (!name) errors['candidate-name'] = 'Enter your full name.';
    if (!dob) errors['candidate-dob'] = 'Enter your date of birth.';
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(exam)) errors['candidate-exam'] = 'Use letters, numbers, hyphens, or underscores for the exam ID.';
    preferences.forEach((district, index) => {
      if (preferences.indexOf(district) !== index) errors[`district-${index}`] = 'Choose a district you have not selected above.';
    });
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      setApplyState({ error: 'Check the highlighted fields and submit again.' });
      focusSection(Object.keys(errors)[0]);
      return;
    }
    setApplyState({ busy: 'Submitting your application…' });
    try {
      const response = await api('/candidates', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name, exam, dob,
          preferences, accessibility: Number(form.get('accessibility')), waived: form.has('waived'),
        }),
      });
      const candidate = await response.json();
      const issued = { reference: applicationReference(candidate.id), key: candidate.token, exam };
      setReceipt(issued);
      setShowReceiptKey(false);
      setReference(issued.reference);
      setKey(issued.key);
      setShowKey(false);
      setData(null);
      setLookupState({});
      setLookupErrors({});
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
    const errors = {};
    if (!id) errors['application-reference'] = 'Enter the full reference shown on your application.';
    if (!/^[a-f0-9]{64}$/.test(secret)) errors['access-key'] = 'Enter the 64-character private access key.';
    setLookupErrors(errors);
    if (Object.keys(errors).length) {
      setLookupState({ error: 'Check your application credentials and try again.' });
      focusSection(Object.keys(errors)[0]);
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
    openCandidatePanel(null);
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
    setLookupErrors({});
    setDownloadState({});
  }

  function openOperator(initial = {}) {
    if (mobileMenu.current) mobileMenu.current.open = false;
    setShowKey(false);
    setShowReceiptKey(false);
    setOperator(initial);
    focusSection('operator-title');
  }

  function examinationDashboard(record) {
    return <CandidateDashboard data={record} reference={record && applicationReference(record.id)} busy={controlsBusy}
      sample={candidatePanel === 'sample'} onApply={() => openCandidatePanel('apply')} onLookup={() => openCandidatePanel('status')} onDemo={runReviewerDemo}>
      {candidatePanel === 'sample' && <p role="status" className="sr-only">{demoState.message}</p>}
      <CandidateCards data={record} onDownload={download} downloadBusy={controlsBusy}
        downloadFeedback={record && downloadState.id === record.id && <Feedback {...downloadState} />} />
    </CandidateDashboard>;
  }

  const mainNavigation = <>
    <button type="button" disabled={controlsBusy} onClick={() => openCandidatePanel('status')}>My Application</button>
    <button type="button" disabled={controlsBusy} onClick={() => openCandidatePanel('help')}>How it works</button>
    <button type="button" disabled={controlsBusy} onClick={() => openOperator()}>Demo Operator</button>
  </>;
  const candidateNavigation = [[null, 'Overview'], ['apply', 'Apply for Exam'], ['status', 'My Application'], ['help', 'Help']];

  return <>
    <a className="skip-link" href="#main-content">Skip to content</a>
    {!operator && <header className="topbar">
      <div className="topbar-inner">
        <button type="button" className="brand" disabled={controlsBusy} onClick={() => openCandidatePanel(null)}>
          <span className="brand-mark" aria-hidden="true">PH</span>
          <span>ParikshaHub<small>Recruitment Examination Portal</small></span>
        </button>
        <nav className="desktop-navigation" aria-label="Main navigation">{mainNavigation}</nav>
        <details className="mobile-navigation" ref={mobileMenu}>
          <summary>Menu</summary>
          <nav aria-label="Mobile navigation">
            <button type="button" disabled={controlsBusy} onClick={() => openCandidatePanel('apply')}>Apply for Exam</button>
            {mainNavigation}
          </nav>
        </details>
      </div>
    </header>}
    <div className={operator ? 'operator-layout' : 'portal-layout'}>
      {!operator && <aside className="portal-sidebar">
        <nav aria-label="Candidate dashboard navigation">
          {candidateNavigation.map(([panel, title]) => <button key={title} type="button" disabled={controlsBusy}
            aria-current={candidatePanel === panel || (panel === null && candidatePanel === 'sample') ? 'page' : undefined}
            onClick={() => openCandidatePanel(panel)}>{title}</button>)}
        </nav>
      </aside>}
    <main className={operator ? 'operator-main' : 'portal-main'} id="main-content" tabIndex={-1}>
      {operator ? <OperatorDesk initial={operator} resolveCandidate={candidateId} Feedback={Feedback} keyAttempts={keyAttempts.current}
        onLookup={() => openCandidatePanel('status')} onBack={() => openCandidatePanel(null)} request={operatorRequest} /> : <>
        {!candidatePanel && examinationDashboard(data)}
        {candidatePanel === 'sample' && demoData && examinationDashboard(demoData)}
        {candidatePanel === 'sample' && !demoData && <section id="reviewer-demo" className="panel reviewer-result" aria-labelledby="reviewer-result-title">
          <div className="panel-heading">
            <p className="eyebrow">Synthetic demonstration</p>
            <h1 id="reviewer-result-title" tabIndex={-1}>Sample examination</h1>
            <p>This sample uses a fee-waived candidate. The ₹500 payment scenario is covered by separate automated tests.</p>
          </div>
          <DemoProgress stage={demoState.stage ?? 0} />
          <Feedback {...demoState} />
          {demoState.error && <button type="button" className="secondary sample-retry" onClick={runReviewerDemo}>Try again with a fresh sample</button>}
        </section>}
        {candidatePanel === 'help' && <section className="panel workspace" aria-labelledby="help-title">
          <h1 id="help-title" tabIndex={-1}>How it works</h1>
          <ol className="help-steps">
            <li><strong>Apply for Examination.</strong> Enter synthetic candidate details, a new examination ID such as <code>manual-demo-01</code>, and three district preferences. Choose North first for this walkthrough. Select any accessibility support you want to try and tick <strong>Apply fee waiver (demo)</strong>. After applying, save your examination ID, application reference and private access key.</li>
            <li><strong>Open Demo Operator.</strong> Select <strong>Process this demo application</strong> on the registration receipt to carry over your examination ID and reference. You can also use <strong>Open Demo Operator</strong> below or <strong>Demo Operator</strong> in the navigation, then enter the same examination ID yourself.</li>
            <li><strong>Assign a seat and generate the admit card.</strong> Under <strong>Prepare Examination</strong>, choose <strong>Configure Centres</strong>. Save a North centre with a seat that matches the candidate's accessibility requirements. Choose <strong>Allocate Seats</strong> and run the allocation. Open <strong>Generate Cards</strong>, select <strong>Queue admit cards</strong>, then use <strong>Refresh card progress</strong> until the card is ready.</li>
            <li><strong>Check your seat and download the PDF.</strong> In <strong>My Application</strong>, enter the application reference and private access key, then select <strong>Check status</strong>. Confirm the centre, shift and seat. Select <strong>Download Admit Card</strong> when the card is ready.</li>
            <li><strong>Upload answers and start scoring.</strong> Return to <strong>Demo Operator</strong> and use the same examination ID. Under <strong>Process Answer Sheets</strong>, choose <strong>Upload Answer Sheets</strong>, enter the application reference and sample answers such as <code>ABCD</code>, then submit. After the upload completes, choose <strong>Publish Answer Key</strong> and submit revision <code>1</code> with key <code>ABCD</code> and a reason such as “Initial demo result”. Results publish automatically after scoring.</li>
            <li><strong>View your results.</strong> Under <strong>Publish Results</strong>, select <strong>Open candidate status</strong>. Check status with both credentials again. Once published, the dashboard shows raw marks, normalized score, rank and answer-key revision. Open <strong>View Detailed Marks</strong> for question-wise marks and the revision reason. If the result is pending, check again after scoring finishes.</li>
          </ol>
          <button type="button" onClick={() => openCandidatePanel('status')}>My Application</button>
          <div className="operator-subsection">
            <h2>Demo Operator</h2>
            <p>To run the whole journey automatically, choose <strong>Try Sample Examination</strong> from the candidate overview. Both walkthroughs use a demo fee waiver.</p>
            <button type="button" className="secondary" disabled={controlsBusy} onClick={() => openOperator()}>Open Demo Operator</button>
          </div>
        </section>}
        <div id="application-tools">
          <section id="application" hidden={candidatePanel !== 'apply'} className="panel workspace" aria-labelledby="apply-title">
            <div className="panel-heading">
              <h1 id="apply-title" tabIndex={-1}>Apply for Examination</h1>
              <p>Use synthetic details for the local demonstration.</p>
            </div>
            <form onSubmit={apply} noValidate aria-busy={Boolean(applyState.busy)} onChange={event => {
              const id = event.target.id;
              if (id.startsWith('district-')) {
                setFieldErrors(previous => Object.fromEntries(Object.entries(previous).filter(([field]) => !field.startsWith('district-'))));
              } else if (fieldErrors[id]) {
                setFieldErrors(previous => ({ ...previous, [id]: undefined }));
              }
            }}>
              <div className="registration-fields">
                <fieldset disabled={controlsBusy}>
                  <legend>Candidate details</legend>
                  <Field name="candidate-name" label="Full name" error={fieldErrors['candidate-name']}>
                    <input name="name" autoComplete="name" required maxLength={200} placeholder="As shown on your ID" />
                  </Field>
                  <Field name="candidate-dob" label="Date of birth" error={fieldErrors['candidate-dob']}>
                    <input name="dob" type="date" autoComplete="bday" required />
                  </Field>
                </fieldset>
                <fieldset disabled={controlsBusy}>
                  <legend>Exam details</legend>
                  <Field name="candidate-exam" label="Exam ID" error={fieldErrors['candidate-exam']} hint="Use the ID provided by the exam operator.">
                    <input name="exam" defaultValue="demo" required maxLength={100} />
                  </Field>
                  <label>Accessibility support
                    <select name="accessibility" aria-describedby="accessibility-help">
                      <option value="0">No support needed</option>
                      <option value="1">Ground-floor seat</option>
                      <option value="2">Scribe to write answers</option>
                      <option value="3">Ground-floor seat and scribe</option>
                    </select>
                    <small id="accessibility-help">Choose a ground-floor seat, help writing answers, or both.</small>
                  </label>
                </fieldset>
              </div>
              <fieldset disabled={controlsBusy}>
                <legend>District preferences</legend>
                <div className="fields three">
                  {['first', 'second', 'third'].map((name, index) => <Field key={name} name={'district-' + index}
                    label={['First choice', 'Second choice', 'Third choice'][index]} error={fieldErrors['district-' + index]}>
                    <select name={name} defaultValue={districts[index]}>{districts.map(district => <option key={district}>{district}</option>)}</select>
                  </Field>)}
                </div>
              </fieldset>
              <label className="check"><input type="checkbox" name="waived" disabled={controlsBusy} /> Apply fee waiver (demo)</label>
              <button type="submit" disabled={controlsBusy}>{applyState.busy ? 'Submitting…' : 'Submit application'}</button>
            </form>
            <Feedback {...applyState} />
            {receipt && <div className="receipt">
              <h3>Save your application credentials</h3>
              <p>Exam {receipt.exam}. Save both values securely for your next visit. Treat the private access key like a password.</p>
              <div className="receipt-row">
                <div><span>Application reference</span><code>{receipt.reference}</code></div>
                <button type="button" className="secondary" onClick={() => copy(receipt.reference, 'Application reference')}>Copy reference</button>
              </div>
              <div className="receipt-row">
                <div><span>Private access key</span><code id="receipt-key">{showReceiptKey ? receipt.key : 'Key hidden'}</code></div>
                <div className="receipt-actions">
                  <button type="button" className="secondary" aria-controls="receipt-key" aria-expanded={showReceiptKey} onClick={() => setShowReceiptKey(!showReceiptKey)}>{showReceiptKey ? 'Hide private key' : 'Show private key'}</button>
                  <button type="button" className="secondary" onClick={() => copy(receipt.key, 'Private access key')}>Copy key</button>
                </div>
              </div>
              <Feedback message={copyMessage} />
              <div className="operator-actions">
                <button type="button" disabled={controlsBusy} onClick={checkReceipt}>Check My Application</button>
                <button type="button" className="secondary" disabled={controlsBusy} onClick={() => openOperator({ exam: receipt.exam, reference: receipt.reference })}>Process this demo application</button>
              </div>
            </div>}
          </section>
          <section id="status" hidden={candidatePanel !== 'status'} className="panel workspace" aria-labelledby="status-title">
            <div className="panel-heading">
              <h1 id="status-title" tabIndex={-1}>Check My Application</h1>
              <p>Use the reference and private key issued with your application.</p>
            </div>
            <form className="lookup-form" onSubmit={lookup} noValidate aria-busy={Boolean(lookupState.busy)}>
              <div className="fields two">
                <Field name="application-reference" label="Application reference" error={lookupErrors['application-reference']}>
                  <input required value={reference} autoCapitalize="characters" spellCheck={false} placeholder="PH-…" disabled={controlsBusy} onChange={event => editCredentials(setReference, event.target.value)} />
                </Field>
                <div className="key-field">
                  <label htmlFor="access-key">Private access key</label>
                  <div className="key-row">
                    <input id="access-key" required type={showKey ? 'text' : 'password'} value={key} autoComplete="off" spellCheck={false}
                      aria-invalid={lookupErrors['access-key'] ? true : undefined} aria-describedby={lookupErrors['access-key'] ? 'access-key-error' : undefined}
                      disabled={controlsBusy} onChange={event => editCredentials(setKey, event.target.value)} />
                    <button type="button" className="secondary" onClick={() => setShowKey(!showKey)} aria-controls="access-key">{showKey ? 'Hide key' : 'Show key'}</button>
                  </div>
                  {lookupErrors['access-key'] && <p className="field-error" id="access-key-error">{lookupErrors['access-key']}</p>}
                </div>
              </div>
              <button type="submit" disabled={controlsBusy}>{lookupState.busy ? 'Checking status…' : 'Check status'}</button>
            </form>
            <Feedback {...lookupState} />
          </section>
        </div>
      </>}
    </main>
    </div>
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
