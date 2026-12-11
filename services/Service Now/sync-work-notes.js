// Table: Incident · When: after · Update · Order 300
// Condition: work_notes changes AND u_linear_id is not empty
(function executeRule(current, previous) {
  var note = current.work_notes.getJournalEntry(1) + '';
  // Journal entry format: "<date> - <author> (Work notes)\n<text>"
  var nl = note.indexOf('\n');
  var header = nl > -1 ? note.substring(0, nl) : '';
  var text = (nl > -1 ? note.substring(nl + 1) : note).trim();
  if (!text || /^\[Linear\]/.test(text)) return; // anti-loop
  var author = header.replace(/^.*? - /, '').replace(/ \(Work notes\)$/, '');
  try {
    var lc = new LinearClient();
    var threadId = current.u_linear_thread_id + '';
    if (!threadId) {
      // Incident escalated before threads existed: open the thread now
      threadId = lc.createSupportThread(current.u_linear_id + '', current);
      var gr = new GlideRecord('incident');
      if (gr.get(current.getUniqueValue())) { gr.u_linear_thread_id = threadId; gr.setWorkflow(false); gr.update(); }
    }
    lc.gql('mutation($i:CommentCreateInput!){ commentCreate(input:$i){ success } }', { i: {
      issueId: current.u_linear_id + '', parentId: threadId,
      body: '**ServiceNow ' + current.number + ' — ' + author + '**\n\n' + text } });
  } catch (e) { gs.error('Linear work note sync failed for ' + current.number + ': ' + e.message); }
})(current, previous);
