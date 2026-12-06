import React, { useRef, useState } from 'react';

function choices(value, filler) {
  const text = value.toUpperCase().replace(/\s/g, '');
  if (!/^[ABCD-]{1,150}$/.test(text)) throw new Error('Enter 1 to 150 answers using A, B, C, D, or a dash.');
  return [...text.padEnd(150, filler)];
}

export async function operatorJson(request, path, method, body) {
  const response = await request(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.status === 204 ? null : response.json();
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function uploadSyntheticSheet(request, exam, candidateId, answers, onProgress) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(JSON.stringify([{ candidateId, answers }]));
  const hash = await sha256(bytes);
  const path = '/uploads/ui-' + await sha256(encoder.encode(JSON.stringify([exam, hash])));
  const session = await operatorJson(request, path, 'PUT', { exam, bytes: bytes.length, hash });
  let received = session.received;
  if (!Number.isInteger(received) || received < 0 || received > bytes.length) throw new Error('The saved upload could not be checked. Try again.');
  onProgress?.(received, bytes.length);
  while (received < bytes.length) {
    const response = await request(path + '/parts/' + received, {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes.subarray(received, received + 256),
    });
    const next = (await response.json()).received;
    if (!Number.isInteger(next) || next <= received || next > bytes.length) throw new Error('The upload offset could not be confirmed. Retry with the same answers.');
    received = next;
    onProgress?.(received, bytes.length);
  }
  return operatorJson(request, path + '/complete', 'POST');
}

export function submitDemoKey(request, path, key, version, reason, publishAt = new Date().toISOString()) {
  return operatorJson(request, path + '/keys', 'POST', {
    version, answers: { 1: key, 2: key, 3: key }, reason, publishAt,
  });
}

function OperatorStage({ number, title, description, actions, active, busy, onOpen, children }) {
  return <section className="operator-card" aria-labelledby={'operator-title-' + number}>
    <span className="operator-number" aria-hidden="true">0{number}</span>
    <div className="operator-card-body">
      <h2 id={'operator-title-' + number}>{title}</h2>
      <p className="operator-description">{description}</p>
      <div className="operator-path">
        {actions.map(([label, target], index) => <React.Fragment key={label}>
          {index > 0 && <span aria-hidden="true">→</span>}
          <button type="button" disabled={busy} onClick={() => onOpen(target)} aria-expanded={active} aria-controls={'operator-stage-' + number}>{label}</button>
        </React.Fragment>)}
      </div>
      <div className="operator-stage" id={'operator-stage-' + number} hidden={!active} aria-busy={busy}>{children}</div>
    </div>
  </section>;
}

export function OperatorDesk({ initial, resolveCandidate, request, Feedback, onLookup, onBack }) {
  const [exam, setExam] = useState(initial.exam ?? '');
  const [reference, setReference] = useState(initial.reference ?? '');
  const [state, setState] = useState({});
  const [cardProgress, setCardProgress] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [publication, setPublication] = useState(null);
  const [stage, setStage] = useState(initial.exam ? 0 : null);
  const keyAttempts = useRef(new Map());
  const examPath = () => {
    const id = exam.trim();
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error('Enter the Exam ID from the candidate application.');
    return '/exams/' + id;
  };

  const json = (path, method, body) => operatorJson(request, path, method, body);

  async function run(label, action) {
    setState({ busy: label });
    try {
      setState({ message: await action() });
    } catch (error) {
      setState({ error: error.message });
    }
  }

  function configure(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run('Saving centre capacity…', async () => {
      const counts = ['general', 'ground', 'scribe', 'both'].map(name => Number(form.get(name)));
      await json(examPath() + '/centres', 'POST', {
        id: form.get('centre').trim(), district: form.get('district'), shift: Number(form.get('shift')), counts,
      });
      return 'Centre capacity saved.';
    });
  }

  function allocate() {
    void run('Assigning seats…', async () => {
      const result = await json(examPath() + '/allocate', 'POST');
      return `${result.assigned} new seat assignments. ${result.unassigned.length} eligible applications still awaiting a seat.`;
    });
  }

  function queueCards() {
    void run('Queueing admit cards…', async () => {
      const result = await json(examPath() + '/cards', 'POST');
      setCardProgress(await json(examPath() + '/card-progress', 'GET'));
      return `${result.queued} new admit card jobs queued.`;
    });
  }

  function refreshCards() {
    void run('Checking admit card progress…', async () => {
      setCardProgress(await json(examPath() + '/card-progress', 'GET'));
      return 'Card progress refreshed.';
    });
  }

  function upload(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run('Validating and uploading the answer sheet…', async () => {
      examPath();
      const candidateId = resolveCandidate(reference);
      if (!candidateId) throw new Error('Enter a valid candidate application reference.');
      const answers = choices(form.get('answers'), '-').map(choice => choice === '-' ? null : choice);
      setUploadProgress(null);
      const accepted = await uploadSyntheticSheet(request, exam.trim(), candidateId, answers,
        (received, total) => setUploadProgress({ received, total }));
      return accepted.duplicate ? 'This answer sheet was already accepted.' : 'Answer sheet accepted.';
    });
  }

  function publish(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run('Submitting the answer key…', async () => {
      const key = choices(form.get('key'), 'A').map(choice => choice === '-' ? null : [choice]);
      const path = examPath();
      const version = Number(form.get('version'));
      const reason = form.get('reason').trim();
      const identity = JSON.stringify([path, version, reason, key]);
      if (!keyAttempts.current.has(identity)) keyAttempts.current.set(identity, new Date().toISOString());
      const accepted = await submitDemoKey(request, path, key, version, reason, keyAttempts.current.get(identity));
      setPublication({ exam: exam.trim(), version: accepted.version, reason });
      setStage(2);
      return 'Answer key accepted. Results are set to release when scoring finishes.';
    });
  }

  const busy = Boolean(state.busy);
  function openStage(index, target) {
    setStage(index);
    setState({});
    requestAnimationFrame(() => document.getElementById(target)?.focus());
  }
  return <div className="operator-workspace">
    <header className="operator-heading">
      <div>
        <h1 id="operator-title" tabIndex={-1}>Examination Management</h1>
        <p>Manage each stage of the examination in the right order.</p>
      </div>
      <button type="button" className="secondary" disabled={busy} onClick={onBack}>Candidate portal</button>
    </header>
    <div className="panel operator-context" hidden={stage === null}>
      <label>Examination ID<input value={exam} disabled={busy} maxLength={100} onChange={event => {
        setExam(event.target.value);
        setCardProgress(null);
        setUploadProgress(null);
        setPublication(null);
        setState({});
      }} placeholder="Exam ID from the candidate application" /></label>
    </div>
    <div className={state.busy || state.message || state.error ? 'operator-feedback' : undefined}>
      <Feedback {...state} />
    </div>
    <OperatorStage number={1} title="Prepare Examination" description="Configure centres, allocate seats, and generate admit cards."
      actions={[["Configure Centres", "centre-controls"], ["Allocate Seats", "allocation-controls"], ["Generate Cards", "card-controls"]]}
      active={stage === 0} busy={busy} onOpen={target => openStage(0, target)}>
      <form onSubmit={configure} id="centre-controls" tabIndex={-1}>
        <fieldset disabled={busy}>
          <legend>Centre capacity</legend>
          <div className="fields three">
            <label>Centre ID<input name="centre" defaultValue="CENTRE-01" required maxLength={100} /></label>
            <label>District<select name="district">{['North', 'South', 'West'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Shift<select name="shift">{[1, 2, 3].map(value => <option key={value}>{value}</option>)}</select></label>
          </div>
          <div className="fields two">
            {[['general', 'General seats'], ['ground', 'Ground-floor seats'], ['scribe', 'Seats with a scribe'], ['both', 'Ground floor and scribe']].map(([name, label]) =>
              <label key={name}>{label}<input type="number" name={name} defaultValue={1} min={0} max={1200} required /></label>)}
          </div>
        </fieldset>
        <button disabled={busy}>Save centre</button>
      </form>
      <div className="operator-subsection">
        <h3 id="allocation-controls" tabIndex={-1}>Candidate allocation</h3>
        <p>Assign vacant seats to applicants who have paid the fee or received a waiver.</p>
        <button type="button" onClick={allocate} disabled={busy}>Allocate seats</button>
      </div>
      <div className="operator-subsection">
        <h3 id="card-controls" tabIndex={-1}>Admit card generation</h3>
        <p>Queue admit cards after allocating seats. Check how many are ready or failed.</p>
        <div className="operator-actions">
          <button type="button" onClick={queueCards} disabled={busy}>Queue admit cards</button>
          <button type="button" className="secondary" onClick={refreshCards} disabled={busy}>Refresh card progress</button>
        </div>
        {cardProgress && <p className="operator-progress" role="status">{cardProgress.completed} of {cardProgress.total} cards ready · {cardProgress.failed} failed</p>}
      </div>
    </OperatorStage>
    <OperatorStage number={2} title="Process Answer Sheets" description="Upload responses, publish the answer key and calculate scores."
      actions={[["Upload Answer Sheets", "sheet-controls"], ["Publish Answer Key", "key-controls"], ["Calculate Scores", "key-controls"]]}
      active={stage === 1} busy={busy} onOpen={target => openStage(1, target)}>
      <p>Upload one synthetic answer sheet for each allocated candidate before submitting the key.</p>
      <form id="sheet-controls" tabIndex={-1} onSubmit={upload} onChange={() => setUploadProgress(null)}>
        <fieldset disabled={busy}>
          <legend>Candidate answer sheet</legend>
          <label>Application reference<input value={reference} required onChange={event => setReference(event.target.value)} placeholder="PH-…" /></label>
          <label>Candidate answers<input name="answers" defaultValue="ABCD" required aria-describedby="sheet-help" /></label>
          <small id="sheet-help">Use A–D for answers and a dash for a blank. If an upload stops, submit the same reference and answers to resume.</small>
        </fieldset>
        <button disabled={busy}>Upload Answer Sheets</button>
        {uploadProgress && <div className="upload-progress">
          <progress aria-label="Answer sheet bytes received" value={uploadProgress.received} max={uploadProgress.total} />
          <p role="status">{uploadProgress.received} of {uploadProgress.total} bytes received</p>
        </div>}
      </form>
      <form id="key-controls" tabIndex={-1} onSubmit={publish} className="operator-subsection">
        <fieldset disabled={busy}>
          <legend>Answer key and scoring</legend>
          <label>Revision<input name="version" type="number" min="1" max="2147483647" defaultValue="1" required /></label>
          <label>Correct answers<input name="key" defaultValue="ABCD" required aria-describedby="key-help" /></label>
          <small id="key-help">The demo uses one key for all shifts. A dash drops a question. Remaining correct answers default to A.</small>
          <label>Revision reason<input name="reason" defaultValue="Initial demo result" maxLength={500} required /></label>
        </fieldset>
        <button disabled={busy}>Submit key and start scoring</button>
      </form>
    </OperatorStage>
    <OperatorStage number={3} title="Publish Results" description="Review calculated scores and make verified results available."
      actions={[["Review Results", "publication-controls"], ["Publish Results", "publication-controls"]]}
      active={stage === 2} busy={busy} onOpen={target => openStage(2, target)}>
      <p id="publication-controls" tabIndex={-1}>Submitting an answer key schedules automatic release after scoring. Open a candidate application to confirm the result is visible.</p>
      <dl className="publication-summary">
        <div><dt>Examination ID</dt><dd>{exam.trim() || 'Enter an examination ID above'}</dd></div>
        <div><dt>Answer-key version</dt><dd>{publication?.version ?? 'No key confirmed in this session'}</dd></div>
        <div><dt>Scoring status</dt><dd>{publication ? 'Request accepted. Completion is unverified.' : 'Check the candidate application to verify.'}</dd></div>
        <div><dt>Publication status</dt><dd>{publication ? 'Set to release after scoring. Visibility is unverified.' : 'Check the candidate application to verify.'}</dd></div>
        {publication && <div><dt>Revision reason</dt><dd>{publication.reason}</dd></div>}
      </dl>
      <button type="button" className="secondary" disabled={busy} onClick={onLookup}>Open candidate status</button>
    </OperatorStage>
  </div>;
}
