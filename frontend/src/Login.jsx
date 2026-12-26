import { useState } from 'react';
import { api } from './api.js';

export default function Login({ onDone }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    const form = Object.fromEntries(new FormData(event.target));
    try { onDone(await api(signup ? '/auth/signup' : '/auth/login', { method: 'POST', body: form })); }
    catch (e) { setError(e.message); }
  }

  return (
    <main className="front">
      <form className="card" onSubmit={submit}>
        <h1>FlowOS</h1>
        <p>Your code, tasks, docs, terminal and logs, connected.</p>
        {signup && <label>Name<input name="name" required autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={signup ? 10 : 1} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">{signup ? 'Create account' : 'Log in'}</button>
        <button type="button" className="link" onClick={() => setSignup(!signup)}>{signup ? 'I already have an account' : 'Create an account'}</button>
      </form>
    </main>
  );
}
