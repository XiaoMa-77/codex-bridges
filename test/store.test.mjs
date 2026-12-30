import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, reserveTask, propose, participate, recordReview, findRequest, replayReview, reviewState } from '../src/store.mjs';
import { checkText, validateWait } from '../src/protocol.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bridge-'));
  const db = openStore(dir);
  t.after(() => {
    db.close();
    rmSync(dir, {recursive: true, force: true});
  });
  return db;
}

const job = (id, conversation = 'session') => ({
  id, conversation, owner: 'test', project: 'p', key: 'p', mode: 'read-only',
  criteria: 'Both lines', requestId: id, requestHash: 'digest',
});
const read = (db, id) => db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
const finish = (db, id) => db.prepare("UPDATE tasks SET status='completed',result='draft' WHERE id=?").run(id);
const review = {id: 'one', decision: 'revise', feedback: 'Add line two', evidence: 'Only one line present'};

test('a busy project rolls back the rejection and permits later retry', t => {
  const db = fixture(t);
  reserveTask(db, job('one'), 'draft');
  finish(db, 'one');
  reserveTask(db, job('other', 'unrelated'), 'concurrent');
  assert.throws(() => reserveTask(db, job('two'), 'fix', review), /Project busy/);
  assert.equal(reviewState(read(db, 'one')), 'pending');
  assert.equal(read(db, 'two'), undefined);
  finish(db, 'other');
  reserveTask(db, job('two'), 'fix', review);
  const parent = read(db, 'one');
  assert.equal(replayReview(db, parent, review), 'two');
  assert.throws(() => replayReview(db, parent, {...review, decision: 'accept'}), /already/);
  assert.equal(read(db, 'two').parent_id, parent.id);
});

test('only the most recent completed round can be reviewed', t => {
  const db = fixture(t);
  reserveTask(db, job('one'), 'draft');
  assert.throws(() => recordReview(db, 'one', review), /latest/);
  finish(db, 'one');
  reserveTask(db, job('two'), 'follow up');
  assert.throws(() => recordReview(db, 'one', review), /latest/);
  finish(db, 'two');
  const blocked = {decision: 'blocked', evidence: 'Missing test fixture', feedback: null};
  propose(db,'two','blocked',blocked.evidence);
  assert.equal(reviewState(read(db, 'two')), 'awaiting_user');
  assert.throws(()=>participate(db,'two',{action:'confirm',proposalId:JSON.parse(read(db,'two').proposal).id}),/复核/);
  assert.throws(()=>recordReview(db,'two',{decision:'accept'}),/Only the user/);
});

test('requests are scoped to project and cannot be reused for other instructions', t => {
  const db = fixture(t);
  reserveTask(db, job('one'), 'draft');
  assert.equal(findRequest(db, 'p', 'one', 'digest'), 'one');
  assert.equal(findRequest(db, 'other', 'one', 'digest'), undefined);
  assert.throws(() => findRequest(db, 'p', 'one', 'modified'), /different instructions/);
});

test('blank evidence, oversized feedback and invalid wait durations fail', () => {
  assert.throws(() => checkText('  ', 'evidence', 4000));
  assert.throws(() => checkText('x'.repeat(12001), 'feedback', 12000));
  for (const value of [-1, 61, 2.5, '1']) assert.throws(() => validateWait(value));
  validateWait(0);
  validateWait(60);
});

test('archive error rolls back revision and receipt, and pending input prevents a concurrent approval',t=>{
  const db=fixture(t);
  reserveTask(db,job('one'),'draft');
  finish(db,'one');
  propose(db,'one','ready','verified');
  const original=read(db,'one').proposal;
  const inboxId=participate(db,'one',{action:'message',text:'changes'});
  assert.throws(()=>participate(db,'one',{action:'confirm',proposalId:JSON.parse(original).id}),/投递/);
  assert.throws(()=>reserveTask(db,{...job('two'),inboxId},'changes',{...review,inboxId},()=>{throw Error('disk full');}),/disk full/);
  assert.equal(read(db,'one').decision,null);
  assert.equal(read(db,'one').proposal,original);
  assert.equal(read(db,'two'),undefined);
  assert.equal(db.prepare('SELECT target FROM deliveries WHERE message=?').get(inboxId).target,null);
});
