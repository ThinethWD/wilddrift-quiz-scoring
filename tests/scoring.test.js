import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ExcelJS from 'exceljs';
import {calculate, roundScores} from '../src/scoring.js';
import {parseKahoot, exportScores} from '../src/workbook.js';
const fixture = async number => JSON.parse(await readFile(new URL(`fixtures/round${number}.json`, import.meta.url)));
const r1 = await fixture(1), r2 = await fixture(2), r5 = await fixture(5);
const teams = ['S','T','R','G'].map(name => ({id: name, name, participant_names: [], kahoot_aliases: []}));
const event = {round_count: 5, name: 'Test quiz'};
const wrap = (report, number, mapping = {S:'S',T:'T',R:'R',G:'G'}) => ({round_number:number,status:'ready',raw_report:report,resolution_data:{mapping,choices:{},absent:[]}});
const rounds = [wrap(r1,1),wrap(r2,2)];
const adjustment = {id:'a',sequence:1,created_at:'2026-01-01',active:true,kind:'question_override',team_id:null,round_number:2,question_number:6,points:1000,reason:'Award full points'};

test('original two-round totals reproduce Kahoot results', () => {
 assert.deepEqual(calculate(event,teams,rounds,[]).standings.map(r=>[r.name,r.total]),[['S',9810],['R',8966],['T',8959],['G',8058]]);
});
test('1000-point replacement changes rank and adds only the difference', () => {
 assert.deepEqual(calculate(event,teams,rounds,[adjustment]).standings.map(r=>[r.name,r.total]),[['S',9940],['T',9127],['R',9109],['G',8206]]);
});
test('cancelling Q6 removes its original contribution from every team', () => {
 const scored=calculate(event,teams,rounds,[{...adjustment,points:0}]);
 assert.deepEqual(scored.standings.map(r=>[r.name,r.total]),[['S',8940],['T',8127],['R',8109],['G',7206]]);
});
test('undo restores the exact original standings', () => {
 assert.deepEqual(calculate(event,teams,rounds,[{...adjustment,active:false}]),calculate(event,teams,rounds,[]));
});
test('latest matching override wins, including global after individual', () => {
 const personal={...adjustment,id:'b',sequence:2,team_id:'S',points:500};
 assert.equal(calculate(event,teams,rounds,[adjustment,personal]).standings.find(r=>r.name==='S').total,9440);
 assert.equal(calculate(event,teams,rounds,[personal,{...adjustment,sequence:3}]).standings.find(r=>r.name==='S').total,9940);
});
test('event and round adjustments each count once', () => {
 const bonus={...adjustment,kind:'bonus',round_number:null,question_number:null,team_id:'S',points:100};
 const penalty={...bonus,id:'b',sequence:2,kind:'penalty',round_number:1,points:-50};
 const row=calculate(event,teams,rounds,[bonus,penalty]).standings[0];
 assert.equal(row.total,9860); assert.equal(row.scores[0],5306); assert.equal(row.bonus,100);
});
test('Tt reconnect merges into 4789 without counting missing device entries', () => {
 const roster=['Era','D','Tt'].map(name=>({id:name,name}));
 const report=wrap(r5,5,{Era:'Era',D:'D',Tt:'Tt',Tt2:'Tt'});
 assert.equal(calculate(event,roster,[report],[]).standings.find(r=>r.name==='Tt').total,4789);
});
test('unknown names and missing teams block calculation', () => {
 assert.throws(()=>calculate(event,teams,[wrap(r1,1,{})],[]),/Assign/);
 assert.throws(()=>calculate(event,[...teams,{id:'extra',name:'Extra'}],rounds,[]),/absent/);
});
test('overlapping device submissions require explicit choice', () => {
 const roster=[{id:'merged',name:'Merged'},{id:'T',name:'T'},{id:'G',name:'G'}];
 const round=wrap(r1,1,{S:'merged',R:'merged',T:'T',G:'G'});
 const review=roundScores(r1,round.resolution_data,roster);
 assert.equal(review.conflicts.length,8); assert.equal(review.problems.length,8);
 for(const conflict of review.conflicts) round.resolution_data.choices[conflict.key]=conflict.rows.find(row=>row.player==='S').id;
 assert.equal(calculate(event,roster,[round],[]).standings.find(row=>row.name==='Merged').total,5356);
});
test('ties use competition ranks and future rounds remain blank', () => {
 const scored=calculate(event,teams,[wrap(r1,1)],[{...adjustment,kind:'bonus',round_number:null,question_number:null,team_id:'T',points:821}]);
 assert.deepEqual(scored.standings.map(row=>row.rank),[1,1,3,4]);
 assert.equal(scored.standings[0].scores[1],null);
});
async function workbookBytes(total=959) {
 const wb=new ExcelJS.Workbook();
 const raw=wb.addWorksheet('Raw Report Data');
 raw.addRow(['Question Number','Question','Player','Answer','Answer Status','Score (points)']);
 raw.addRow([3,'First question','Team A','Yes','Correct',959]);
 const final=wb.addWorksheet('Final Scores');
 final.addRow(['Quiz R1']); final.addRow(['Final Scores']); final.addRow(['Rank','Player','Total score (points)']); final.addRow([1,'Team A',total]);
 return wb.xlsx.writeBuffer();
}
test('Excel parser maps slide 3 to scored question 1 and verifies totals', async()=>{
 const parsed=await parseKahoot(await workbookBytes()); assert.equal(parsed.questions[0].number,1); assert.equal(parsed.questions[0].slide,3); assert.equal(parsed.detectedRound,1);
 await assert.rejects(()=>workbookBytes(960).then(parseKahoot),/add to 959/);
});
test('export contains the checked total and all supporting sheets', async()=>{
 const bytes=await exportScores(event,teams,rounds,[adjustment],calculate(event,teams,rounds,[adjustment]));
 const wb=new ExcelJS.Workbook(); await wb.xlsx.load(bytes);
 assert.equal(wb.getWorksheet('Leaderboard').getRow(2).getCell(9).value,9940);
 assert.equal(wb.worksheets.length,5);
});
