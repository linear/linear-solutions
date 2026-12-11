// Table: Incident · When: async · Insert + Update · Order 200
// Condition: u_escalate_to_linear is true AND u_linear_id is empty
(function executeRule(current, previous) {
  var lc = new LinearClient();
  var incUrl = gs.getProperty('glide.servlet.uri') + 'incident.do?sys_id=' + current.getUniqueValue();
  try {
    // 1. Idempotence: is this incident already linked to a Linear issue?
    var existing = lc.gql('query($url:String!){ attachmentsForURL(url:$url){ nodes{ issue{ id identifier url } } } }', { url: incUrl });
    var issue = existing.attachmentsForURL.nodes.length ? existing.attachmentsForURL.nodes[0].issue : null;

    if (!issue) {
      // 2. Resolve the target team and its Triage state
      var t = lc.gql('query($k:String!){ teams(filter:{key:{eq:$k}}){ nodes{ id triageEnabled states(filter:{type:{eq:"triage"}}){ nodes{ id } } } } }',
        { k: gs.getProperty('linear.team_key', 'ENG') });
      var team = t.teams.nodes[0];
      var prioMap = { '1': 1, '2': 2, '3': 3, '4': 4, '5': 4 }; // ServiceNow priority -> Linear priority
      var desc = '**Escalated from ServiceNow ' + current.number + '**\n\n' +
        '- Caller: ' + current.caller_id.getDisplayValue() + '\n' +
        '- Customer: ' + gs.getProperty('linear.default_customer', 'Pearson') + '\n' +
        '- Assignment group: ' + current.assignment_group.getDisplayValue() + '\n' +
        '- Priority: ' + current.priority.getDisplayValue() + '\n\n' +
        (current.description + '' || current.short_description + '');
      var input = { teamId: team.id, title: current.short_description + '', description: desc, priority: prioMap[current.priority + ''] || 0 };
      if (team.triageEnabled && team.states.nodes.length) input.stateId = team.states.nodes[0].id;
      issue = lc.gql('mutation($i:IssueCreateInput!){ issueCreate(input:$i){ issue{ id identifier url } } }', { i: input }).issueCreate.issue;

      // 3. Link back to ServiceNow (attachment URL = idempotency key)
      lc.gql('mutation($i:AttachmentCreateInput!){ attachmentCreate(input:$i){ success } }', { i: {
        issueId: issue.id, url: incUrl, title: 'ServiceNow ' + current.number,
        subtitle: current.state.getDisplayValue(), metadata: { sys_id: current.getUniqueValue(), number: current.number + '' } } });

      // 4. Customer Request (aggregates demand per customer)
      try {
        var cname = gs.getProperty('linear.default_customer', 'Pearson');
        var c = lc.gql('query($n:String!){ customers(filter:{name:{eq:$n}}){ nodes{ id } } }', { n: cname }).customers.nodes;
        var cid = c.length ? c[0].id : lc.gql('mutation($i:CustomerCreateInput!){ customerCreate(input:$i){ customer{ id } } }', { i: { name: cname } }).customerCreate.customer.id;
        lc.gql('mutation($i:CustomerNeedCreateInput!){ customerNeedCreate(input:$i){ success } }', { i: {
          customerId: cid, issueId: issue.id, body: current.number + ' — ' + current.short_description + ' (reported by ' + current.caller_id.getDisplayValue() + ')' } });
      } catch (ce) { gs.warn('Linear customer request skipped: ' + ce.message); }
    }

    // 5. Write the link back to the incident
    var gr = new GlideRecord('incident');
    if (gr.get(current.getUniqueValue())) {
      gr.u_linear_id = issue.id;
      gr.u_linear_url = issue.url;
      gr.work_notes = 'Escalated to engineering in Linear: ' + issue.identifier + ' ' + issue.url;
      gr.setWorkflow(false);
      gr.update();
    }
  } catch (e) {
    gs.error('Linear escalation failed for ' + current.number + ': ' + e.message);
    var g2 = new GlideRecord('incident');
    if (g2.get(current.getUniqueValue())) { g2.work_notes = 'Linear escalation failed: ' + e.message; g2.setWorkflow(false); g2.update(); }
  }
})(current, previous);
