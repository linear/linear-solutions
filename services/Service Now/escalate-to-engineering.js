// Table: Incident · When: async · Insert + Update · Order 200
// Condition: u_escalate_to_linear is true AND u_linear_id is empty
(function executeRule(current, previous) {
  var lc = new LinearClient();
  try {
    // 1. Idempotence: is this incident already linked to a Linear issue?
    var existing = lc.gql('query($url:String!){ attachmentsForURL(url:$url){ nodes{ issue{ id identifier url team{ name } } } } }',
      { url: lc.incidentUrl(current) });
    var issue = existing.attachmentsForURL.nodes.length ? existing.attachmentsForURL.nodes[0].issue : null;

    if (!issue) {
      // 2. Team (and its Triage state), optional template
      var t = lc.gql('query($k:String!){ teams(filter:{key:{eq:$k}}){ nodes{ id name triageEnabled states(filter:{type:{eq:"triage"}}){ nodes{ id } } } } }',
        { k: gs.getProperty('linear.team_key', 'ENG') });
      var team = t.teams.nodes[0];
      var prioMap = { '1': 1, '2': 2, '3': 3, '4': 4, '5': 4 }; // ServiceNow priority -> Linear priority
      var desc = '**Escalated from ServiceNow ' + current.number + '**\n\n' +
        '- Caller: ' + current.caller_id.getDisplayValue() + '\n' +
        '- Company: ' + (current.company.getDisplayValue() || '—') + '\n' +
        '- Assignment group: ' + current.assignment_group.getDisplayValue() + '\n' +
        '- Priority: ' + current.priority.getDisplayValue() + '\n\n' +
        ((current.description + '') || (current.short_description + ''));
      var input = { teamId: team.id, title: current.short_description + '', description: desc, priority: prioMap[current.priority + ''] || 0 };
      var templateId = gs.getProperty('linear.template_id', '');
      if (templateId) input.templateId = templateId;
      if (team.triageEnabled && team.states.nodes.length) input.stateId = team.states.nodes[0].id;
      issue = lc.gql('mutation($i:IssueCreateInput!){ issueCreate(input:$i){ issue{ id identifier url team{ name } } } }', { i: input }).issueCreate.issue;

      // 3. Link back to ServiceNow (attachment URL = idempotency key)
      lc.linkIncident(issue.id, current);

      // 4. Customer Request (customer from company / caller domain)
      try { lc.addCustomerRequest(issue.id, current); }
      catch (ce) { gs.warn('Linear customer request skipped: ' + ce.message); }
    }

    // 5. Support thread: the only comments shared with ServiceNow
    var threadId = lc.createSupportThread(issue.id, current);

    // 6. Write back and put the incident on hold for engineering
    var gr = new GlideRecord('incident');
    if (gr.get(current.getUniqueValue())) {
      gr.u_linear_id = issue.id;
      gr.u_linear_url = issue.url;
      gr.u_linear_thread_id = threadId;
      lc.holdForEngineering(gr);
      gr.work_notes = '[Linear] Escalated to ' + issue.team.name + ' as ' + issue.identifier + ' (Triage). ' +
        'Work notes on this incident are shared in the issue\'s support thread. ' + issue.url;
      gr.setWorkflow(false);
      gr.update();
    }
  } catch (e) {
    gs.error('Linear escalation failed for ' + current.number + ': ' + e.message);
    var g2 = new GlideRecord('incident');
    if (g2.get(current.getUniqueValue())) { g2.work_notes = '[Linear] Escalation failed: ' + e.message; g2.setWorkflow(false); g2.update(); }
  }
})(current, previous);
