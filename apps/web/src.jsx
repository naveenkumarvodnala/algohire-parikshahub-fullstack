import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

function App() {
  const [token,setToken] = useState('');
  const [candidateId,setCandidateId] = useState('');
  const [data,setData] = useState(null);
  const [message,setMessage] = useState('');

  async function run(task) {
    setMessage('');
    try { await task(); }
    catch (error) { setMessage(error.message); }
  }

  async function api(path, options) {
    const response = await fetch('/api'+path,options);
    if (!response.ok) throw new Error(`Request failed (${response.status}). Check the candidate ID and try again.`);
    return response;
  }

  function access(secret) { return { headers: { authorization: `Bearer ${secret}` } }; }

  function apply(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const response = await api('/candidates',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({
          name:form.get('name'),exam:form.get('exam'),dob:form.get('dob'),
          preferences:[form.get('first'),form.get('second'),form.get('third')],
          accessibility:Number(form.get('accessibility')),waived:form.has('waived'),
        }),
      });
      const candidate = await response.json();
      setCandidateId(candidate.id);
      setToken(candidate.token);
      setData(null);
      setMessage('Application created. Save your candidate ID and access token for future access.');
    });
  }

  function lookup(event) {
    event.preventDefault();
    void run(async () => {
      const id = candidateId.trim();
      const secret = token.trim();
      const [allocation,card,results] = await Promise.all(['allocations','cards','results'].map(async route=>{
        const response = await api(`/${route}/${encodeURIComponent(id)}`,access(secret));
        return response.json();
      }));
      setData({id,secret,allocation,card,results});
    });
  }

  function download(id,secret) {
    void run(async () => {
      const response = await api(`/cards/${encodeURIComponent(id)}/pdf`,access(secret));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'admit-card.pdf';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
  }

  return <main>
    <header><p>Recruitment examination</p><h1>ParikshaHub</h1></header>
    <div className="panels">
      <section>
        <h2>New application</h2>
        <form onSubmit={apply}>
          <label>Full name<input name="name" required maxLength={200}/></label>
          <label>Exam ID<input name="exam" defaultValue="demo" required/></label>
          <label>Date of birth<input name="dob" type="date" required/></label>
          {['first','second','third'].map((name,i)=><label key={name}>District preference {i+1}
            <select name={name} defaultValue={['North','South','West'][i]}>
              {['North','South','West'].map(district=><option key={district}>{district}</option>)}
            </select>
          </label>)}
          <label>Accessibility<select name="accessibility">
            <option value="0">None</option><option value="1">Ground floor</option>
            <option value="2">Scribe</option><option value="3">Ground floor and scribe</option>
          </select></label>
          <label className="check"><input type="checkbox" name="waived"/> Fee waiver (demo)</label>
          <button>Submit application</button>
        </form>
      </section>
      <section>
        <h2>Candidate status</h2>
        <form onSubmit={lookup}>
          <label>Candidate ID<input required value={candidateId} onChange={event=>setCandidateId(event.target.value)}/></label>
          <label>Access token<input required value={token} onChange={event=>setToken(event.target.value)}/></label>
          <button>Check status</button>
        </form>
        <p role="status">{message}</p>
        {data && <>
          <h3>Seat allocation</h3>
          <p>{data.allocation ? `${data.allocation.centre_id} · Shift ${data.allocation.shift} · Seat ${data.allocation.seat_no}` : 'Pending'}</p>
          <h3>Admit card</h3><p>{data.card.status.replaceAll('_',' ')}</p>
          {data.card.status==='completed' && <button onClick={()=>download(data.id,data.secret)}>Download PDF</button>}
          <h3>Results</h3>
          {data.results.length===0 && <p>No published results.</p>}
          {data.results.map(result=><article key={result.version}>
            <strong>Revision {result.version} · Rank {result.rank}</strong>
            <p>Raw {result.raw} · Normalised {result.normalized}</p>
            <p>{result.reason}</p>
            <details><summary>Marks by question</summary><ol>{result.marks.map((mark,index)=><li key={index}>{mark}</li>)}</ol></details>
          </article>)}
        </>}
      </section>
    </div>
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
