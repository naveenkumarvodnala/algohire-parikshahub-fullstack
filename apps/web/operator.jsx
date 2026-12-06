import React, { useState } from 'react';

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

export async function uploadSyntheticSheet(request, exam, candidateId, answers) {
  const bytes = new TextEncoder().encode(JSON.stringify([{ candidateId, answers }]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const path = '/uploads/ui-' + crypto.randomUUID();
  await operatorJson(request, path, 'PUT', { exam, bytes: bytes.length, hash });
  await request(path + '/parts/0', {
    method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes,
  });
  return operatorJson(request, path + '/complete', 'POST');
}

export function submitDemoKey(request, path, key, version, reason) {
  return operatorJson(request, path + '/keys', 'POST', {
    version, answers: { 1: key, 2: key, 3: key }, reason, publishAt: new Date().toISOString(),
  });
}

export function OperatorDesk({ initial, resolveCandidate, request, Feedback }) {
  const [exam, setExam] = useState(initial.exam ?? '');
  const [reference, setReference] = useState(initial.reference ?? '');
  const [state, setState] = useState({});
  const [cardProgress, setCardProgress] = useState(null);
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
      const accepted = await uploadSyntheticSheet(request, exam.trim(), candidateId, answers);
      return accepted.duplicate ? 'This answer sheet was already accepted.' : 'Answer sheet accepted.';
    });
  }

  function publish(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run('Submitting the answer key…', async () => {
      const key = choices(form.get('key'), 'A').map(choice => choice === '-' ? null : [choice]);
      await submitDemoKey(request, examPath(), key, Number(form.get('version')), form.get('reason').trim());
      return 'Answer key accepted. Results appear in the candidate portal after scoring finishes.';
    });
  }

  const busy = Boolean(state.busy);
  return <>
    <div className="hero">
      <p className="eyebrow">Local demonstration</p>
      <h1>Demo operator</h1>
      <p>Set up exam capacity, assign seats, issue admit cards, and publish results for synthetic applications.</p>
    </div>
    <section className="panel operator-context" aria-labelledby="operator-exam">
      <h2 id="operator-exam">Exam in use</h2>
      <label>Exam ID<input value={exam} disabled={busy} maxLength={100} onChange={event => {
        setExam(event.target.value);
        setCardProgress(null);
        setState({});
      }} placeholder="Exam ID from the candidate application" /></label>
      <Feedback {...state} />
    </section>
    <div className="panels">
      <section className="panel" aria-labelledby="operator-cards" aria-busy={busy}>
        <div className="panel-heading"><h2 id="operator-cards">Seats and admit cards</h2><p>Register a centre before allocating eligible applications.</p></div>
        <form onSubmit={configure}>
          <fieldset disabled={busy}>
            <legend>Centre inventory</legend>
            <label>Centre ID<input name="centre" defaultValue="CENTRE-01" required maxLength={100} /></label>
            <div className="fields two">
              <label>District<select name="district">{['North','South','West'].map(value => <option key={value}>{value}</option>)}</select></label>
              <label>Shift<select name="shift">{[1,2,3].map(value => <option key={value}>{value}</option>)}</select></label>
            </div>
            <div className="fields two">
              {[['general','General seats'],['ground','Ground floor'],['scribe','Scribe'],['both','Ground floor and scribe']].map(([name,label]) =>
                <label key={name}>{label}<input type="number" name={name} defaultValue={1} min={0} max={1200} required /></label>)}
            </div>
          </fieldset>
          <button disabled={busy}>Save centre</button>
        </form>
        <div className="operator-actions">
          <button type="button" onClick={allocate} disabled={busy}>Allocate seats</button>
          <button type="button" onClick={queueCards} disabled={busy}>Queue admit cards</button>
          <button type="button" className="secondary" onClick={refreshCards} disabled={busy}>Refresh card progress</button>
        </div>
        {cardProgress && <p className="operator-progress">{cardProgress.completed} of {cardProgress.total} cards complete · {cardProgress.failed} failed</p>}
      </section>
      <section className="panel" aria-labelledby="operator-results" aria-busy={busy}>
        <div className="panel-heading"><h2 id="operator-results">Sheets and results</h2><p>Upload one synthetic sheet per allocated candidate before releasing the key.</p></div>
        <form onSubmit={upload}>
          <fieldset disabled={busy}>
            <legend>Candidate answer sheet</legend>
            <label>Application reference<input value={reference} required onChange={event => setReference(event.target.value)} placeholder="PH-…" /></label>
            <label>Candidate answers<input name="answers" defaultValue="ABCD" required aria-describedby="sheet-help" /></label>
            <small id="sheet-help">Use A–D for answers and a dash for a blank. Remaining questions are blank.</small>
          </fieldset>
          <button disabled={busy}>Upload answer sheet</button>
        </form>
        <form onSubmit={publish} className="publish-form">
          <fieldset disabled={busy}>
            <legend>Answer key and release</legend>
            <label>Revision<input name="version" type="number" min="1" max="2147483647" defaultValue="1" required /></label>
            <label>Correct answers<input name="key" defaultValue="ABCD" required aria-describedby="key-help" /></label>
            <small id="key-help">This demo uses the same key for all shifts. A dash drops a question. Remaining correct answers default to A.</small>
            <label>Revision reason<input name="reason" defaultValue="Initial demo result" maxLength={500} required /></label>
          </fieldset>
          <button disabled={busy}>Score and publish when ready</button>
        </form>
      </section>
    </div>
  </>;
}
