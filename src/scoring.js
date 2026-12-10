export function integer(value, label) {
  const number = Number(value);
  if (value === '' || value === null || value === undefined || !Number.isSafeInteger(number)) {
    throw new Error(`${label} must be a whole number.`);
  }
  return number;
}

export function roundScores(report, resolution, teams) {
  const mapping = resolution.mapping || {};
  const choices = resolution.choices || {};
  const absent = resolution.absent || [];
  const problems = [];
  const teamIds = new Set(teams.map(team => team.id));
  for (const player of report.players) {
    if (!teamIds.has(mapping[player.name])) problems.push(`Assign “${player.name}” to a team.`);
  }
  const detail = [];
  const conflicts = [];
  for (const team of teams) {
    const names = report.players.filter(player => mapping[player.name] === team.id).map(player => player.name);
    if (!names.length && !absent.includes(team.id)) problems.push(`Confirm whether ${team.name} was absent.`);
    for (const question of report.questions) {
      const rows = report.responses.filter(row => names.includes(row.player) && row.question === question.number);
      const submitted = rows.filter(row => row.status !== 'Missing');
      const key = `${team.id}:${question.number}`;
      let chosen = submitted[0];
      if (submitted.length > 1) {
        chosen = submitted.find(row => row.id === choices[key]);
        conflicts.push({key, team: team.name, question: question.number, rows: submitted, selected: chosen?.id || ''});
        if (!chosen) problems.push(`Choose the answer to count for ${team.name}, Q${question.number}.`);
      }
      detail.push({teamId: team.id, question: question.number, points: chosen?.points || 0,
        player: chosen?.player || '', answer: chosen?.answer || '', status: chosen?.status || 'Missing'});
    }
  }
  return {detail, conflicts, problems};
}

export function calculate(event, teams, rounds, adjustments) {
  const ready = rounds.filter(round => round.status === 'ready');
  const details = [];
  const active = adjustments.filter(item => item.active).sort((a, b) =>
    (a.sequence || 0) - (b.sequence || 0) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  for (const round of ready) {
    const result = roundScores(round.raw_report, round.resolution_data, teams);
    if (result.problems.length) throw new Error(`Round ${round.round_number}: ${result.problems.join(' ')}`);
    for (const row of result.detail) {
      const overrides = active.filter(item => item.kind === 'question_override' &&
        item.round_number === round.round_number && item.question_number === row.question &&
        (!item.team_id || item.team_id === row.teamId));
      const override = overrides.at(-1);
      details.push({...row, round: round.round_number, original: row.points,
        points: override ? override.points : row.points, reason: override?.reason || ''});
    }
  }
  const standings = teams.map(team => {
    const scores = Array.from({length: event.round_count}, (_, index) => {
      const round = index + 1;
      if (!ready.some(item => item.round_number === round)) return null;
      const questionTotal = details.filter(row => row.teamId === team.id && row.round === round)
        .reduce((sum, row) => sum + row.points, 0);
      const delta = active.filter(item => item.kind !== 'question_override' && item.round_number === round &&
        (!item.team_id || item.team_id === team.id)).reduce((sum, item) => sum + item.points, 0);
      return questionTotal + delta;
    });
    const bonus = active.filter(item => item.kind !== 'question_override' && item.round_number === null &&
      (!item.team_id || item.team_id === team.id)).reduce((sum, item) => sum + item.points, 0);
    const total = scores.reduce((sum, value) => sum + (value || 0), bonus);
    if (!Number.isSafeInteger(total)) throw new Error('Score exceeds the supported integer range.');
    return {teamId: team.id, name: team.name, company: team.company_name || '', scores, bonus, total};
  }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  standings.forEach((row, index) => {
    row.rank = index && row.total === standings[index - 1].total ? standings[index - 1].rank : index + 1;
  });
  return {standings, details};
}
