import ExcelJS from 'exceljs';
import { integer } from './scoring.js';

function value(cell) {
  const raw = cell.value;
  if (raw === null || raw === undefined) return '';
  if (typeof raw !== 'object') return raw;
  if ('result' in raw) return raw.result;
  if (raw.richText) return raw.richText.map(item => item.text).join('');
  if (raw.text) return raw.text;
  throw new Error('Unsupported cell content in the Kahoot report.');
}

export async function parseKahoot(bytes) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  const raw = workbook.getWorksheet('Raw Report Data');
  const final = workbook.getWorksheet('Final Scores');
  if (!raw || !final) throw new Error('Use the full Kahoot Excel export with Raw Report Data and Final Scores sheets.');
  const headers = [];
  raw.getRow(1).eachCell((cell, column) => { headers[column] = String(value(cell)).trim(); });
  const required = ['Question Number', 'Question', 'Player', 'Answer', 'Answer Status', 'Score (points)'];
  for (const header of required) if (!headers.includes(header)) throw new Error(`Missing report column: ${header}`);
  const source = [];
  raw.eachRow((row, index) => {
    if (index === 1) return;
    const entry = Object.fromEntries(headers.map((header, column) => [header, value(row.getCell(column))]).filter(([header]) => header));
    if (entry.Player === '' && entry['Question Number'] === '') return;
    source.push(entry);
  });
  const questionsBySlide = new Map();
  for (const row of source) {
    const slide = integer(row['Question Number'], 'Question number');
    const text = String(row.Question);
    if (questionsBySlide.has(slide) && questionsBySlide.get(slide) !== text) throw new Error('Conflicting question text for the same slide.');
    questionsBySlide.set(slide, text);
  }
  const questions = [...questionsBySlide].sort((a, b) => a[0] - b[0])
    .map(([slide, text], index) => ({number: index + 1, slide, text}));
  if (!questions.length) throw new Error('The report has no scored questions.');
  const seen = new Set();
  const responses = source.map(row => {
    const player = String(row.Player);
    if (!player.trim()) throw new Error('A response has an empty player name.');
    const question = questions.find(item => item.slide === Number(row['Question Number'])).number;
    const status = String(row['Answer Status']);
    if (!['Correct', 'Incorrect', 'Missing'].includes(status)) throw new Error(`Unsupported answer status “${status}”. Please review the report format.`);
    const points = integer(row['Score (points)'], 'Question score');
    if (points < 0) throw new Error('A Kahoot question score is negative.');
    const id = JSON.stringify([player, question]);
    if (seen.has(id)) throw new Error(`Duplicate response for ${player}, Q${question}.`);
    seen.add(id);
    return {id, player, question, status, points, answer: String(row.Answer), seconds: row['Answer Time (seconds)']};
  });
  let headerRow = 0;
  let playerColumn = 0;
  let scoreColumn = 0;
  final.eachRow((row, index) => {
    row.eachCell((cell, column) => {
      if (value(cell) === 'Player') { headerRow = index; playerColumn = column; }
      if (String(value(cell)).startsWith('Total score')) scoreColumn = column;
    });
  });
  if (!headerRow || !scoreColumn) throw new Error('Final Scores headings were not recognised.');
  const players = [];
  final.eachRow((row, index) => {
    if (index <= headerRow || value(row.getCell(playerColumn)) === '') return;
    const name = String(value(row.getCell(playerColumn)));
    const total = integer(value(row.getCell(scoreColumn)), 'Final score');
    if (players.some(player => player.name === name)) throw new Error(`Duplicate player name “${name}” in Final Scores.`);
    const sum = responses.filter(response => response.player === name).reduce((result, response) => result + response.points, 0);
    if (sum !== total) throw new Error(`${name}: question scores add to ${sum}, but Kahoot lists ${total}. Import paused.`);
    players.push({name, total});
  });
  if (!players.length) throw new Error('No players found.');
  if (responses.some(row => !players.some(player => player.name === row.player))) throw new Error('A response player is missing from Final Scores.');
  const title = String(value(final.getCell('A1')));
  const roundMatch = title.match(/\b(?:R|Round\s*)(\d+)\b/i);
  return {title, detectedRound: roundMatch ? Number(roundMatch[1]) : null, questions, players, responses};
}

export async function exportScores(event, teams, rounds, adjustments, result) {
  const workbook = new ExcelJS.Workbook();
  const leaderboard = workbook.addWorksheet('Leaderboard');
  leaderboard.addRow(['Rank', 'Team', ...Array.from({length: event.round_count}, (_, i) => `Round ${i + 1}`), 'Event adjustments', 'Total']);
  for (const row of result.standings) leaderboard.addRow([row.rank, row.name, ...row.scores, row.bonus, row.total]);
  const details = workbook.addWorksheet('Question scores');
  details.addRow(['Team', 'Round', 'Question', 'Kahoot name', 'Answer', 'Status', 'Original points', 'Adjusted points', 'Reason']);
  for (const row of result.details) details.addRow([teams.find(team => team.id === row.teamId).name, row.round, row.question,
    row.player, row.answer, row.status, row.original, row.points, row.reason]);
  const changes = workbook.addWorksheet('Adjustments');
  changes.addRow(['Sequence', 'Team', 'Round', 'Question', 'Action', 'Points', 'Reason', 'Active', 'Created']);
  for (const item of adjustments) changes.addRow([item.sequence, teams.find(team => team.id === item.team_id)?.name || 'All teams',
    item.round_number, item.question_number, item.kind, item.points, item.reason, item.active, item.created_at]);
  const imports = workbook.addWorksheet('Original responses');
  imports.addRow(['Round', 'File', 'Player', 'Question', 'Answer', 'Status', 'Points', 'Seconds']);
  for (const round of rounds) for (const row of round.raw_report.responses || []) {
    imports.addRow([round.round_number, round.source_filename, row.player, row.question, row.answer, row.status, row.points, row.seconds]);
  }
  const roster = workbook.addWorksheet('Teams');
  roster.addRow(['Team', 'Company', 'Participants', 'Confirmed aliases']);
  for (const team of teams) roster.addRow([team.name, team.company_name, team.participant_names.join(', '), team.kahoot_aliases.join(', ')]);
  workbook.eachSheet(sheet => {
    sheet.getRow(1).font = {bold: true, color: {argb: 'FFFFFFFF'}};
    sheet.getRow(1).fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FF174A40'}};
    sheet.views = [{state: 'frozen', ySplit: 1}];
    sheet.columns.forEach(column => { column.width = 23; });
    sheet.autoFilter = {from: {row: 1, column: 1}, to: {row: 1, column: sheet.columnCount}};
  });
  return workbook.xlsx.writeBuffer();
}
