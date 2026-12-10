import { createClient } from '@supabase/supabase-js';
import { calculate, roundScores, integer } from './scoring.js';
import './style.css';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL || 'https://ttpbrelxmfylgxroxqje.supabase.co',
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_H0XcgCCZMIFTJhhULIiIDw_Nh-RQj76'
);
const root = document.querySelector('#app');
const state = {session: null, events: [], data: null, page: 'teams', draft: null, busy: false, message: '', error: false, editTeam: null};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const fmt = value => value === null ? '—' : Number(value).toLocaleString('en-US');
const options = (items, selected) => items.map(([value, label]) => `<option value="${escape(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${escape(label)}</option>`).join('');
const teamOptions = selected => options([['', 'All teams'], ...state.data.teams.map(team => [team.id, team.name])], selected);
const lines = value => String(value || '').split('\n').map(item => item.trim()).filter(Boolean);
const button = (action, text, extra = '') => `<button type="button" data-action="${action}" ${extra}>${text}</button>`;
const time = value => value ? new Date(value).toLocaleString() : 'Not published yet';

function toast(message, error = false) { state.message = message; state.error = error; }
function check(result) { if (result.error) throw new Error(result.error.message); return result.data; }
function result() { return calculate(state.data.event, state.data.teams, state.data.rounds, state.data.adjustments); }
function reviewPending() { return state.data.rounds.some(round => round.status !== 'ready'); }
async function loadEvents() {
  state.events = check(await supabase.from('quiz_events').select('*').order('created_at', {ascending: false}));
}
async function loadQuiz(id) {
  const data = check(await supabase.rpc('read_quiz', {p_event: id}));
  if (!data) throw new Error('Quiz could not be loaded.');
  state.data = data;
  localStorage.setItem('wilddrift_event', id);
}
async function change(action, payload) {
  check(await supabase.rpc('change_quiz', {p_event: state.data.event.id, p_version: state.data.event.version, p_action: action, p_payload: payload}));
  await loadQuiz(state.data.event.id);
}
async function perform(task) {
  if (state.busy) return;
  state.busy = true;
  root.querySelectorAll('button').forEach(element => { element.disabled = true; });
  try { await task(); }
  catch (error) { toast(error.message, true); }
  finally { state.busy = false; render(); }
}

function leaderboard(rows, rounds) {
  return `<div class="table-wrap"><table class="leaderboard"><thead><tr><th>Rank</th><th>Team</th>${Array.from({length: rounds}, (_, i) => `<th>R${i + 1}</th>`).join('')}<th>Bonus / penalty</th><th>Total</th></tr></thead><tbody>${rows.map(row => `<tr><td><span class="rank">${row.rank}</span></td><td class="team-name">${escape(row.name)}</td>${row.scores.map(score => `<td>${fmt(score)}</td>`).join('')}<td>${fmt(row.bonus)}</td><td class="total">${fmt(row.total)}</td></tr>`).join('')}</tbody></table></div>`;
}

function render() {
  if (location.hash.startsWith('#display=')) return;
  if (!state.session) {
    root.innerHTML = `<main class="login"><div class="brand">WILD<span>DRIFT</span></div><div class="login-card"><p class="eyebrow">QUIZ SCORING</p><h1>Ready for the<br>next round.</h1><p class="muted">Sign in to manage your quizzes and results.</p>${message()}<form data-form="login"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="primary">Sign in →</button></form></div><p class="login-foot">Every round. Every point.</p></main>`;
    return;
  }
  root.innerHTML = `<div class="shell"><aside><div class="brand">WILD<span>DRIFT</span></div><p class="aside-label">QUIZ CONTROL</p><select id="event-picker" aria-label="Select quiz">${options([['', 'Choose a quiz'], ...state.events.map(event => [event.id, event.name])], state.data?.event.id || '')}</select>${button('new-event', '+ New quiz', 'class="quiet"')}<nav>${[['teams','Teams'],['rounds','Round uploads'],['scores','Score desk'],['leaderboard','Leaderboard']].map(([key, name]) => `<button data-action="page" data-page="${key}" class="${state.page === key ? 'active' : ''}">${name}</button>`).join('')}</nav><div class="aside-bottom"><small>${escape(state.session.user.email)}</small>${button('logout', 'Sign out', 'class="quiet"')}</div></aside><main class="workspace"><header><div><p class="eyebrow">ORGANISER WORKSPACE</p><h1>${escape(state.data?.event.name || 'Your quizzes')}</h1></div>${button('refresh', 'Refresh', 'class="secondary"')}</header>${message()}${state.data ? eventContent() : createEvent()}</main></div>`;
}
function message() { return state.message ? `<div class="notice ${state.error ? 'error' : ''}" role="status">${escape(state.message)}</div>` : ''; }
function createEvent() {
  return `<section class="card narrow"><h2>Create a quiz</h2><form data-form="event"><label>Event name<input name="name" required placeholder="Orion Quiz 2026"></label><div class="grid two"><label>Rounds<input type="number" name="rounds" value="5" min="1" max="50" required></label><label>Questions per round<input type="number" name="questions" value="8" min="1" max="100" required></label></div><button class="primary">Create quiz</button></form></section>`;
}
function eventContent() {
  const {teams, rounds, event} = state.data;
  const stats = `<div class="stats"><div><span>Registered teams</span><strong>${teams.length}</strong></div><div><span>Rounds ready</span><strong>${rounds.filter(row => row.status === 'ready').length}<small> / ${event.round_count}</small></strong></div><div><span>Last published</span><strong class="date">${time(state.data.publication?.published_at)}</strong></div></div>`;
  return stats + ({teams: teamsPage, rounds: roundsPage, scores: scoresPage, leaderboard: leaderboardPage}[state.page])();
}
function teamsPage() {
  const editing = state.data.teams.find(team => team.id === state.editTeam);
  return `<div class="grid team-grid"><section class="card"><div class="section-head"><h2>Team register</h2><span class="muted">Use these names in Kahoot</span></div><div class="team-list">${state.data.teams.map((team, index) => `<div class="team-item"><span class="team-index">${String(index + 1).padStart(2, '0')}</span><div><strong>${escape(team.name)}</strong><small>${escape(team.company_name || '')}${team.participant_names.length ? ` · ${team.participant_names.length} participants` : ''}</small></div>${button('edit-team', 'Edit', `class="secondary" data-id="${team.id}"`)}</div>`).join('') || '<p class="empty">Add your first company or team to get started.</p>'}</div></section><section class="card"><h2>${editing ? 'Edit team' : 'Add a team'}</h2><form data-form="team"><input type="hidden" name="id" value="${editing?.id || ''}"><label>Team / Kahoot name<input name="name" required value="${escape(editing?.name || '')}" placeholder="ABC Company"></label><label>Company name<input name="company" value="${escape(editing?.company_name || '')}" placeholder="Optional"></label><label>Participant names<textarea name="participants" placeholder="One person per line">${escape(editing?.participant_names.join('\n') || '')}</textarea></label><label>Confirmed alternative Kahoot names<textarea name="aliases" placeholder="One confirmed nickname per line">${escape(editing?.kahoot_aliases.join('\n') || '')}</textarea></label><button class="primary">${editing ? 'Save team' : 'Add team'}</button>${editing ? button('cancel-team', 'Cancel', 'class="secondary"') : ''}</form></section></div>`;
}
function roundsPage() {
  if (state.draft) return importReview();
  return `<section class="card"><div class="section-head"><h2>Round uploads</h2><span class="muted">Full Kahoot Excel reports</span></div><div class="round-grid">${Array.from({length: state.data.event.round_count}, (_, index) => {
    const number = index + 1;
    const round = state.data.rounds.find(item => item.round_number === number);
    return `<article class="round-card"><span class="status ${round?.status === 'ready' ? 'ready' : ''}">${round ? round.status.replace('_', ' ') : 'Awaiting upload'}</span><h3>Round ${number}</h3><p>${escape(round?.source_filename || `${state.data.event.questions_per_round} scored questions`)}</p><label class="upload">${round ? 'Replace report' : 'Upload Excel'}<input type="file" accept=".xlsx" data-round="${number}" ${!state.data.teams.length ? 'disabled' : ''}></label>${round ? button('review-round', 'Review team matching', `class="text-button" data-round="${number}"`) : ''}</article>`;
  }).join('')}</div>${!state.data.teams.length ? '<p class="muted">Add your teams before importing a round.</p>' : ''}</section>`;
}
function importReview() {
  const draft = state.draft;
  const review = roundScores(draft.raw_report, draft.resolution_data, state.data.teams);
  const registered = [['', 'Choose the registered team'], ...state.data.teams.map(team => [team.id, team.name])];
  const assigned = new Set(Object.values(draft.resolution_data.mapping));
  const absent = state.data.teams.filter(team => !assigned.has(team.id));
  return `<section class="card"><div class="section-head"><div><p class="eyebrow">IMPORT REVIEW</p><h2>Round ${draft.round_number}</h2><p class="muted">${escape(draft.raw_report.title)} · ${draft.raw_report.questions.length} questions · totals reconciled</p></div>${button('cancel-import', 'Cancel', 'class="secondary"')}</div><h3>Match Kahoot entries</h3><p class="muted">Assign a replacement device name to the same registered team.</p><div class="mapping">${draft.raw_report.players.map((player, index) => `<label><span>${escape(player.name)} <small>${fmt(player.total)} points</small></span><select data-map="${index}">${options(registered, draft.resolution_data.mapping[player.name] || '')}</select></label>`).join('')}</div>${absent.length ? `<h3>Teams without an entry</h3>${absent.map(team => `<label class="check"><input type="checkbox" data-absent="${team.id}" ${draft.resolution_data.absent.includes(team.id) ? 'checked' : ''}>Confirm ${escape(team.name)} was absent for this round and receives zero original points.</label>`).join('')}` : ''}${review.conflicts.length ? `<h3>Overlapping answers</h3><p class="muted">Select one submitted answer for each overlap.</p>${review.conflicts.map(conflict => `<label>${escape(conflict.team)} · Question ${conflict.question}<select data-choice="${escape(conflict.key)}">${options([['', 'Choose the answer to count'], ...conflict.rows.map(row => [row.id, `${row.player} — ${row.points} points — ${row.answer || row.status}`])], conflict.selected)}</select></label>`).join('')}` : ''}<details><summary>View question order</summary><ol>${draft.raw_report.questions.map(question => `<li>${escape(question.text)}</li>`).join('')}</ol></details>${review.problems.length ? `<p class="notice">Resolve ${review.problems.length} item(s) above to save this round.</p>` : '<p class="notice">Team matching is complete. Ready to calculate and save.</p>'}${button('save-round', 'Calculate & save round', `class="primary" ${review.problems.length ? 'disabled' : ''}`)}</section>`;
}
function scoresPage() {
  if (reviewPending()) return '<section class="card"><h2>Review required</h2><p>A team was added after scores were imported. Review the team matching for each uploaded round before editing or publishing scores.</p></section>';
  const ready = state.data.rounds.filter(round => round.status === 'ready');
  if (!ready.length) return '<section class="card"><p class="empty">Upload a round to open the score desk.</p></section>';
  const selected = Number(state.scoreRound || ready[0].round_number);
  const round = ready.find(item => item.round_number === selected) || ready[0];
  const scored = result();
  return `<section class="card"><div class="section-head"><h2>Question scores</h2><select id="score-round" aria-label="Round">${options(ready.map(item => [item.round_number, `Round ${item.round_number}`]), round.round_number)}</select></div><p class="muted">Select a score to replace it. Enter a reason for every change.</p><div class="table-wrap"><table><thead><tr><th>Team</th>${round.raw_report.questions.map(question => `<th title="${escape(question.text)}">Q${question.number}</th>`).join('')}<th>Total</th></tr></thead><tbody>${state.data.teams.map(team => {
    const values = scored.details.filter(row => row.teamId === team.id && row.round === round.round_number);
    const total = scored.standings.find(row => row.teamId === team.id).scores[round.round_number - 1];
    return `<tr><td class="team-name">${escape(team.name)}</td>${values.map(row => `<td><button class="score-cell ${row.reason ? 'changed' : ''}" data-action="edit-score" data-team="${team.id}" data-round="${round.round_number}" data-question="${row.question}" data-points="${row.points}" title="${escape(row.reason || row.status)}">${fmt(row.points)}</button></td>`).join('')}<td class="total">${fmt(total)}</td></tr>`;
  }).join('')}</tbody></table></div><details><summary>Question text</summary><ol>${round.raw_report.questions.map(question => `<li>${escape(question.text)}</li>`).join('')}</ol></details></section><div class="grid two"><section class="card"><h2>Apply a scoring change</h2><form data-form="adjustment" id="adjustment-form"><label>Action<select name="kind"><option value="question_override">Replace a question score</option><option value="bonus">Add bonus points</option><option value="penalty">Deduct penalty points</option></select></label><label>Team<select name="team_id">${teamOptions('')}</select></label><div class="grid two"><label>Round<select name="round_number">${options([['', 'Whole event (bonus / penalty)'], ...ready.map(item => [item.round_number, `Round ${item.round_number}`])], round.round_number)}</select></label><label>Question<input name="question_number" type="number" min="1" max="${state.data.event.questions_per_round}" value="1"></label></div><label>Points<input name="points" type="number" min="0" step="1" required value="0"></label><p class="muted">Use zero to cancel a question. For an override, the latest applicable change takes precedence. Enter bonus and penalty amounts as positive numbers.</p><label>Reason<input name="reason" required placeholder="Adjudicator decision"></label><button class="primary">Preview & apply</button></form></section><section class="card"><h2>Adjustment history</h2><div class="history">${[...state.data.adjustments].reverse().map(item => `<article><strong>${escape(state.data.teams.find(team => team.id === item.team_id)?.name || 'All teams')} · ${fmt(item.points)} points</strong><p>${escape(item.kind.replace('_', ' '))}${item.round_number ? ` · R${item.round_number}` : ' · Event'}${item.question_number ? ` Q${item.question_number}` : ''}</p><p>${escape(item.reason)}</p><small>${time(item.created_at)} · ${item.active ? 'Active' : 'Undone'}</small>${item.active ? button('undo', 'Undo', `class="text-button" data-id="${item.id}"`) : ''}</article>`).join('') || '<p class="muted">Your scoring changes will appear here.</p>'}</div></section></div>`;
}
function leaderboardPage() {
  if (reviewPending()) return '<section class="card"><h2>Review required</h2><p>Resolve uploaded rounds in Round uploads before calculating the leaderboard.</p></section>';
  const scored = result();
  const ready = state.data.rounds.filter(round => round.status === 'ready').length;
  return `<section class="card"><div class="section-head"><div><p class="eyebrow">ORGANISER PREVIEW</p><h2>Standings after ${ready} round${ready === 1 ? '' : 's'}</h2></div><div class="actions">${button('export', 'Export Excel', 'class="secondary"')}${button('print', 'Print', 'class="secondary"')}</div></div>${leaderboard(scored.standings, state.data.event.round_count)}<div class="publish-bar"><p>Publish when these results are ready for the room.</p><div class="actions">${button('display', 'Open projector', 'class="secondary"')}${button('publish', 'Publish leaderboard', `class="primary" ${!ready ? 'disabled' : ''}`)}</div></div><p class="muted">The projector refreshes published scores every five seconds. Equal totals share a rank.</p></section>`;
}

root.addEventListener('submit', event => {
  const form = event.target.closest('form');
  if (!form) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  perform(async () => {
    if (form.dataset.form === 'login') {
      const response = check(await supabase.auth.signInWithPassword({email: data.email, password: data.password}));
      state.session = response.session;
      await loadEvents();
      const selected = localStorage.getItem('wilddrift_event');
      if (state.events.some(item => item.id === selected)) await loadQuiz(selected);
      toast('Signed in.');
    } else if (form.dataset.form === 'event') {
      const created = check(await supabase.from('quiz_events').insert({name: data.name.trim(), round_count: integer(data.rounds, 'Rounds'), questions_per_round: integer(data.questions, 'Questions')}).select().single());
      await loadEvents(); await loadQuiz(created.id); state.page = 'teams'; toast('Quiz created. Add your teams.');
    } else if (form.dataset.form === 'team') {
      await change('team', {id: data.id, name: data.name, company_name: data.company.trim() || data.name.trim(), participants: lines(data.participants), aliases: lines(data.aliases)});
      state.editTeam = null; toast('Team saved.');
    } else if (form.dataset.form === 'adjustment') {
      const amount = integer(data.points, 'Points');
      if (amount < 0 || (data.kind !== 'question_override' && amount === 0)) throw new Error('Enter a positive amount for a bonus or penalty.');
      const round = data.round_number ? integer(data.round_number, 'Round') : null;
      const question = data.kind === 'question_override' ? integer(data.question_number, 'Question') : null;
      if (data.kind === 'question_override' && !round) throw new Error('Select a round for the question override.');
      if (question !== null && (question < 1 || question > state.data.event.questions_per_round)) throw new Error('Choose a valid question.');
      const target = state.data.teams.find(team => team.id === data.team_id)?.name || 'ALL TEAMS';
      const description = data.kind === 'question_override' ? `Set ${target}, Round ${round}, Question ${question} to ${amount} points?` : `${data.kind === 'bonus' ? 'Add' : 'Deduct'} ${amount} points ${data.kind === 'bonus' ? 'to' : 'from'} ${target}${round ? ` in Round ${round}` : ' for the event'}?`;
      if (!confirm(`${description}\nReason: ${data.reason}`)) return;
      await change('adjustment', {kind: data.kind, team_id: data.team_id || null, round_number: round, question_number: question, points: data.kind === 'penalty' ? -amount : amount, reason: data.reason});
      toast('Adjustment saved. Review the leaderboard before publishing.');
    }
  });
});

root.addEventListener('change', event => {
  const target = event.target;
  if (target.id === 'event-picker') return perform(async () => {
    state.draft = null; state.editTeam = null; state.data = null;
    if (target.value) await loadQuiz(target.value);
    toast('');
  });
  if (target.id === 'score-round') { state.scoreRound = target.value; render(); return; }
  if (target.dataset.map !== undefined) {
    const player = state.draft.raw_report.players[Number(target.dataset.map)];
    state.draft.resolution_data.mapping[player.name] = target.value;
    state.draft.resolution_data.choices = {};
    render(); return;
  }
  if (target.dataset.absent) {
    const list = new Set(state.draft.resolution_data.absent);
    if (target.checked) list.add(target.dataset.absent); else list.delete(target.dataset.absent);
    state.draft.resolution_data.absent = [...list]; render(); return;
  }
  if (target.dataset.choice) { state.draft.resolution_data.choices[target.dataset.choice] = target.value; render(); return; }
  if (target.type === 'file' && target.files[0]) {
    const file = target.files[0];
    const number = Number(target.dataset.round);
    perform(async () => {
      if (file.size > 15 * 1024 * 1024) throw new Error('Please upload an Excel report under 15 MB.');
      const bytes = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      if (state.data.rounds.some(round => round.source_sha256 === hash)) throw new Error('This exact report has already been imported. Use Review team matching to edit it.');
      const {parseKahoot} = await import('./workbook.js');
      const report = await parseKahoot(bytes);
      if (report.questions.length !== state.data.event.questions_per_round) throw new Error(`This file has ${report.questions.length} scored questions. This quiz expects ${state.data.event.questions_per_round}.`);
      if (report.detectedRound && report.detectedRound !== number) throw new Error(`The workbook title identifies Round ${report.detectedRound}. Upload it into that round.`);
      if (!report.detectedRound && !confirm(`The workbook title does not identify a round. Confirm this report is Round ${number}.`)) return;
      const existing = state.data.rounds.find(round => round.round_number === number);
      if (existing && !confirm(`Replace Round ${number}? Existing scoring adjustments will also apply to the replacement. The previous import will be kept in the audit history.`)) return;
      const mapping = Object.create(null);
      for (const player of report.players) {
        const matching = state.data.teams.filter(team => team.name === player.name || team.kahoot_aliases.includes(player.name));
        if (matching.length === 1) mapping[player.name] = matching[0].id;
      }
      state.draft = {round_number: number, name: report.title, raw_report: report, source_filename: file.name, source_sha256: hash, replace: Boolean(existing), resolution_data: {mapping, choices: {}, absent: []}};
      toast('Report checked. Confirm the team assignments below.');
    });
  }
});

root.addEventListener('click', event => {
  const element = event.target.closest('[data-action]');
  if (!element || state.busy) return;
  const action = element.dataset.action;
  if (action === 'edit-score') {
    const form = document.querySelector('#adjustment-form');
    form.elements.kind.value = 'question_override';
    form.elements.team_id.value = element.dataset.team;
    form.elements.round_number.value = element.dataset.round;
    form.elements.question_number.value = element.dataset.question;
    form.elements.points.value = element.dataset.points;
    form.scrollIntoView({behavior: 'smooth', block: 'center'}); form.elements.points.focus(); return;
  }
  if (action === 'display') { window.open(`${location.origin}${location.pathname}#display=${state.data.event.display_token}`, '_blank', 'noopener'); return; }
  if (action === 'print') { window.print(); return; }
  perform(async () => {
    if (action === 'page') { state.page = element.dataset.page; toast(''); }
    if (action === 'new-event') { state.data = null; state.draft = null; toast(''); }
    if (action === 'refresh') { await loadEvents(); if (state.data) await loadQuiz(state.data.event.id); state.draft = null; toast('Latest saved data loaded.'); }
    if (action === 'logout') { check(await supabase.auth.signOut()); state.session = null; state.data = null; state.draft = null; toast(''); }
    if (action === 'edit-team') state.editTeam = element.dataset.id;
    if (action === 'cancel-team') state.editTeam = null;
    if (action === 'cancel-import') state.draft = null;
    if (action === 'review-round') {
      state.draft = structuredClone(state.data.rounds.find(round => round.round_number === Number(element.dataset.round)));
      state.draft.replace = false;
      state.draft.resolution_data.absent ||= [];
      toast('');
    }
    if (action === 'save-round') {
      const review = roundScores(state.draft.raw_report, state.draft.resolution_data, state.data.teams);
      if (review.problems.length) throw new Error(review.problems.join(' '));
      await change('round', state.draft); state.draft = null; toast('Round saved. Scores are ready to review.');
    }
    if (action === 'undo') {
      if (!confirm('Undo this adjustment? The previous applicable score will be restored.')) return;
      await change('undo', {id: element.dataset.id}); toast('Adjustment undone.');
    }
    if (action === 'publish') {
      if (!confirm('Publish these standings to the projector page?')) return;
      await change('publish', {standings: result().standings}); toast('Leaderboard published.');
    }
    if (action === 'export') {
      const {exportScores} = await import('./workbook.js');
      const bytes = await exportScores(state.data.event, state.data.teams, state.data.rounds, state.data.adjustments, result());
      const url = URL.createObjectURL(new Blob([bytes], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${state.data.event.name.replace(/[^a-z0-9_-]/gi, '_')}_scores.xlsx`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Excel score report exported.');
    }
  });
});

async function displayMode() {
  const token = location.hash.slice('#display='.length);
  document.body.classList.add('display-mode');
  root.innerHTML = '<main class="projection"><p>Loading published standings…</p></main>';
  async function refresh() {
    try {
      const data = check(await supabase.rpc('get_quiz_display', {p_token: token}));
      if (!data) { root.innerHTML = '<main class="projection"><div class="brand">WILD<span>DRIFT</span></div><h1>Standings will appear here</h1><p>The organiser will publish the scores when ready.</p></main>'; return; }
      root.innerHTML = `<main class="projection"><header><div><div class="brand">WILD<span>DRIFT</span></div><p class="eyebrow">PUBLISHED STANDINGS</p><h1>${escape(data.name)}</h1></div><div class="display-controls"><button id="fullscreen">Full screen</button><button id="display-print">Print</button><label>Text size<select id="display-size">${options([['compact','Compact · all teams'],['large','Large']], sessionStorage.getItem('display-size') || 'compact')}</select></label></div></header>${leaderboard(data.standings, data.round_count)}<footer>Published ${escape(time(data.published_at))}</footer><p id="connection" role="status"></p></main>`;
      root.querySelector('#fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      root.querySelector('#display-print').onclick = () => window.print();
      root.querySelector('#display-size').onchange = event => { sessionStorage.setItem('display-size', event.target.value); document.body.dataset.size = event.target.value; };
      document.body.dataset.size = sessionStorage.getItem('display-size') || 'compact';
    } catch (error) {
      const target = document.querySelector('#connection');
      if (target) target.textContent = 'Connection interrupted. Showing the last received published scores. Retrying…';
      else root.innerHTML = `<main class="projection"><h1>Display unavailable</h1><p>${escape(error.message)}</p><p>Retrying automatically…</p></main>`;
    }
  }
  await refresh(); setInterval(refresh, 5000);
}
window.addEventListener('hashchange', () => location.reload());
async function start() {
  if (location.hash.startsWith('#display=')) { await displayMode(); return; }
  root.innerHTML = '<main class="login"><p>Loading quiz workspace…</p></main>';
  try {
    state.session = check(await supabase.auth.getSession()).session;
    if (state.session) {
      await loadEvents();
      const selected = localStorage.getItem('wilddrift_event');
      if (state.events.some(item => item.id === selected)) await loadQuiz(selected);
    }
  } catch (error) { toast(error.message, true); }
  render();
}
start();
