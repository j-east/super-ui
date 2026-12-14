// Accounts: several logins side by side, for Claude, Antigravity and Codex. An account is a name and a
// folder: Claude Code's configuration directory, a Codex home, or a home folder of its own for
// Antigravity (see src/accounts.ts on the server). This file holds the list as the server last sent it,
// the Account picker used by the New lane form and the start screen, and the Accounts dialog.

let state = { on: false, list: [], any: false, others: {} };
const AGENTS = { claude: 'Claude', agy: 'Antigravity', codex: 'Codex' };
let send = () => {};
let changed = () => {};
let renaming = null; // configDir of the row being renamed

const h = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - at) / 60000)); return m < 1 ? 'just now' : `${m} min ago`; };

/** Whether any account besides the main one exists. When not, no picker and no mark shows anywhere. */
export const accountsOn = () => !!state.on;
export const accountList = () => state.list;
/** One agent's accounts, its main one first. */
export const accountsFor = (agent) => (agent === 'agy' || agent === 'codex' ? state.others?.[agent] ?? [] : state.list);
/** Whether an agent has more than its main account, so a picker for it is worth showing. */
export const pickerOn = (agent) => accountsFor(agent).length > 1;
/** The account folder a tab's session runs under, whichever agent it is ('' is the main one). */
export const tabAccount = (v) => (v.agent === 'claude' ? v.configDir : v.agentDir) || '';
/** That account's name, for any agent. */
export const tabAccountName = (v) => (v.agent === 'claude' ? accountName(v.configDir)
  : accountsFor(v.agent).find((a) => a.configDir === tabAccount(v))?.name ?? (tabAccount(v).split(/[\\/]/).filter(Boolean).pop() || 'Main'));
/** An account's name from the directory a tab carries ('' is the main account). */
export const accountName = (configDir) => state.list.find((a) => a.configDir === (configDir || ''))?.name
  ?? (configDir ? String(configDir).split(/[\\/]/).filter(Boolean).pop() : '');
/** Is this the account new tabs start under? Tabs on any other one get a mark. */
export const isDefaultAccount = (configDir) => (state.list.find((a) => a.isDefault)?.configDir ?? '') === (configDir || '');
export const accountLimit = (configDir) => state.list.find((a) => a.configDir === (configDir || ''))?.limit ?? null;

/**
 * The small mark a tab on a non-default account carries (its name), so you can see whose usage limit it
 * runs against. Nothing for the default account, for another agent, or while there is only one account.
 */
export function accountMark(v) {
  if (v.agent === 'agy' || v.agent === 'codex') {
    if (!v.agentDir) return [];
    const m = h('span', 'acct-mark', tabAccountName(v));
    m.title = `Runs under the "${m.textContent}" ${AGENTS[v.agent]} account`;
    return [m];
  }
  if (!state.on || v.agent !== 'claude' || isDefaultAccount(v.configDir)) return [];
  const name = accountName(v.configDir);
  const limit = accountLimit(v.configDir);
  const out = state.list.find((a) => a.configDir === (v.configDir || ''))?.expired;
  const m = h('span', 'acct-mark' + (limit || out ? ' limited' : ''), name);
  m.title = `Runs under the "${name}" account` + (out ? ', which needs /login' : limit ? `, which hit a usage limit ${ago(limit.at)}` : '');
  return [m];
}

/** The note a tab shows when its account's login has run out: which account, and what to do. `m`: the server's account-login message. */
export function loginNote(m) {
  const box = h('div', 'msg note acct-limit acct-login');
  box.append(h('div', null, state.on ? `The "${m.account}" account needs a login: ${m.text}` : `Claude Code needs a login: ${m.text}`),
    h('div', 'acct-limit-sub', state.on ? `Run /login in this tab to sign in to "${m.account}" again. Until then, Auto leaves that account alone.` : 'Run /login in this tab to sign in again.'));
  const row = h('div', 'acct-limit-row');
  const no = h('button', 'ac-act', 'Dismiss');
  no.onclick = () => box.remove();
  row.append(no);
  box.append(row);
  return box;
}

/**
 * The note a tab shows when its session is told it is at a usage limit: what Claude Code said, and an
 * offer to carry on under another account when one has room. `m`: the server's account-limit message.
 */
export function limitNote(m) {
  const box = h('div', 'msg note acct-limit');
  box.append(h('div', null, state.on ? `The "${m.account}" account is at a usage limit: ${m.text}` : `Usage limit: ${m.text}`));
  if (m.other === undefined) {
    if (state.on) box.append(h('div', 'acct-limit-sub', 'No other account has room right now.'));
    return box;
  }
  const row = h('div', 'acct-limit-row');
  const go = h('button', 'ac-act', `Continue on ${m.otherName}`);
  go.title = `Opens a new Claude session beside this one under the "${m.otherName}" account, in the same folder, and hands it a summary of where this one stands. This conversation stays here.`;
  go.onclick = () => { send({ type: 'account-continue', tab: m.tab, account: m.other }); box.remove(); };
  row.append(go);
  if (m.move) {
    const mv = h('button', 'ac-act', `Move this conversation to ${m.otherName}`);
    mv.title = `Experimental. Copies this conversation's log into the "${m.otherName}" account's folder, ends the session here and resumes it there in this tab. The original log stays where it is.`;
    mv.onclick = () => { send({ type: 'account-move', tab: m.tab, account: m.other }); box.remove(); };
    row.append(mv);
  }
  const no = h('button', 'ac-act', 'Dismiss');
  no.onclick = () => box.remove();
  row.append(no);
  box.append(row);
  return box;
}

/** The picker's last choice: 'auto', or an account's directory. */
export function chosenAccount(agent = 'claude') {
  const v = localStorage.getItem(agent === 'claude' ? 'account' : `account:${agent}`);
  return v !== null && accountsFor(agent).some((a) => a.configDir === v) ? v : 'auto';
}
/** Fill a <select> with "Auto" and each account, keeping the last choice. */
export function fillAccountSelect(sel, agent = 'claude') {
  const note = (a) => (a.expired ? ' (needs /login)' : a.limit ? ` (limit hit ${ago(a.limit.at)})` : !a.loggedIn ? ' (not logged in yet)' : '');
  sel.replaceChildren(new Option('Auto', 'auto'), ...accountsFor(agent).map((a) => new Option(a.name + note(a), a.configDir)));
  sel.value = chosenAccount(agent);
  sel.title = agent === 'claude' ? 'Which Claude login the session runs under. Auto picks the account with the most room: the fewest open sessions, and no usage limit hit in the last hour.'
    : `Which ${AGENTS[agent]} login the session runs under. Auto picks the logged-in account with the fewest open sessions.`;
  sel.onchange = () => { try { localStorage.setItem(agent === 'claude' ? 'account' : `account:${agent}`, sel.value); } catch { /* private mode */ } };
}

const dlg = document.createElement('dialog');
dlg.className = 'ws-dialog cu-dialog ac-dialog';
dlg.innerHTML = `
  <header><h2>Accounts</h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <p class="ws-muted">Each account is a separate login with its own usage limits, for Claude, Antigravity or Codex. A session runs under one account; "Auto" gives a new session to the account with the most room.</p>
    <div class="ac-list"></div>
    <form class="ac-add">
      <select class="ac-agent" title="Which agent the account is for"><option value="claude">Claude</option><option value="agy">Antigravity</option><option value="codex">Codex</option></select>
      <input class="ac-name" maxlength="30" spellcheck="false" autocapitalize="off" placeholder="Name for a new account, for example work">
      <button class="primary" type="submit">Add account</button>
    </form>
    <p class="ac-error" hidden></p>
    <p class="ws-muted">The first time an agent starts on a new account, it asks you to log in, in that tab. The app never logs in for you and never reads a login.</p>
    <p class="ws-muted">An account is a folder of its own (Claude Code's CLAUDE_CONFIG_DIR, or Codex's CODEX_HOME), so it also has its own settings, plugins, MCP servers and session history; a new one starts empty. Removing an account only takes it off this list: its folder, login and sessions are left as they are.</p>
    <p class="ws-muted">Antigravity has no such setting, so its account is a home folder of its own that only agy is started in, with everything from your real home folder linked into it except Library. On a Mac, signing in there shows a "Keychain Not Found" box: press Cancel, and agy keeps the login in the account's folder instead.</p>
  </section>`;
document.body.append(dlg);
dlg.querySelector('.ws-x').onclick = () => dlg.close();
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
dlg.querySelector('.ac-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = dlg.querySelector('.ac-name');
  if (!input.value.trim()) { input.focus(); return; }
  showError('');
  send({ type: 'account-add', name: input.value.trim(), agent: dlg.querySelector('.ac-agent').value });
  input.value = '';
});
function showError(text) {
  const p = dlg.querySelector('.ac-error');
  p.textContent = text; p.hidden = !text;
}

function render() {
  const box = dlg.querySelector('.ac-list');
  // Claude's accounts always; another agent's once it has one besides its main account.
  const groups = [['claude', state.list], ...['agy', 'codex'].filter(pickerOn).map((k) => [k, accountsFor(k)])];
  box.replaceChildren(...groups.flatMap(([agent, list]) => [...(groups.length > 1 ? [h('div', 'ac-group', AGENTS[agent])] : []), ...list.map((a) => {
    const other = agent !== 'claude';
    const row = h('div', 'ac-row');
    const top = h('div', 'ac-top');
    if (renaming === a.configDir && (!other || !a.main)) {
      const input = h('input', 'ac-rename');
      input.value = a.name; input.maxLength = 30; input.spellcheck = false;
      const done = (save) => { const name = input.value.trim(); renaming = null; if (save && name && name !== a.name) send({ type: 'account-rename', configDir: a.configDir, name }); else render(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } });
      input.addEventListener('blur', () => { if (renaming === a.configDir) done(true); });
      top.append(input);
      setTimeout(() => { input.focus(); input.select(); }, 0);
    } else {
      top.append(h('b', 'ac-n', a.name));
      if (a.isDefault && !other) top.append(h('span', 'ac-tag', 'default'));
    }
    const acts = h('span', 'ac-acts');
    const act = (label, title, fn) => { const b = h('button', 'ac-act', label); b.type = 'button'; b.title = title; b.onclick = fn; acts.append(b); };
    if (!other || !a.main) act('Rename', 'Change the name shown here. The folder stays where it is.', () => { renaming = a.configDir; render(); });
    if (!other && !a.isDefault) act('Make default', 'New tabs start under this account, and tabs on any other account carry its name as a mark.', () => send({ type: 'account-default', configDir: a.configDir }));
    if (!a.main) act('Remove', 'Take it off this list. Its folder, login and sessions are not deleted.', () => send({ type: 'account-remove', configDir: a.configDir }));
    top.append(acts);
    const facts = [a.expired ? 'login expired' : a.loggedIn ? 'logged in before' : 'not logged in yet', `${a.tabs} open tab${a.tabs === 1 ? '' : 's'}`];
    const sub = h('div', 'ac-sub');
    sub.append(h('code', null, a.dir), h('span', null, facts.join(' · ')));
    row.append(top, sub);
    if (a.expired) row.append(h('div', 'ac-limit', `Login expired: ${a.expired.text}. Run /login in a tab on this account; Auto skips it until then.`));
    if (a.limit) { const l = h('div', 'ac-limit', `Usage limit hit ${ago(a.limit.at)}: ${a.limit.text}`); row.append(l); }
    return row;
  })]));
}

export function initAccounts(sendFn, onChange) { send = sendFn; changed = onChange ?? changed; }
export function setAccounts(m) {
  state = { on: !!m.on, list: Array.isArray(m.list) ? m.list : [], any: !!m.any, others: m.others && typeof m.others === 'object' ? m.others : {} };
  if (dlg.open) render();
  changed();
}
export function accountError(text) { showError(String(text ?? '')); }
export function openAccounts() {
  renaming = null;
  showError('');
  send({ type: 'accounts-get' }); // tab counts and limits as they are now
  render();
  if (!dlg.open) dlg.showModal();
}
