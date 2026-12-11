// Table: Incident · When: after · Update · Order 300
// Condition: work_notes changes AND u_linear_id is not empty
(function executeRule(current, previous) {
  var note = current.work_notes.getJournalEntry(1) + '';
  // Journal entry format: "<date> - <author> (Work notes)\n<text>"
  var nl = note.indexOf('\n');
  var header = nl > -1 ? note.substring(0, nl) : '';
  var text = (nl > -1 ? note.substring(nl + 1) : note).trim();
  // Anti-loop: ignore notes written by the integration itself
  if (!text || /^\[Linear\]/.test(text) || /^Escalated to engineering in Linear/.test(text) || /^Linear escalation failed/.test(text)) return;
  var author = header.replace(/^.*? - /, '').replace(/ \(Work notes\)$/, '');
  try {
    new LinearClient().gql('mutation($i:CommentCreateInput!){ commentCreate(input:$i){ success } }', { i: {
      issueId: current.u_linear_id + '',
      body: '**ServiceNow ' + current.number + ' — ' + author + '**\n\n' + text } });
  } catch (e) { gs.error('Linear work note sync failed for ' + current.number + ': ' + e.message); }
})(current, previous);
