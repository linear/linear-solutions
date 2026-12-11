// API ID: linear · Resource: POST /webhook · Requires authentication: false
// Linear webhook URL: https://<instance>.service-now.com/api/<namespace>/linear/webhook (events: Issues + Comments)
(function process(request, response) {
  var lc = new LinearClient();
  var raw = request.body.dataString + '';

  // 1. Authenticity + freshness (Method B). Method A: set linear.webhook_verify = false
  if (gs.getProperty('linear.webhook_verify', 'true') == 'true') {
    var sig = request.getHeader('linear-signature');
    var payload0 = {};
    try { payload0 = JSON.parse(raw); } catch (pe) {}
    if (!lc.verifyWebhook(raw, sig) || !lc.isFresh(payload0.webhookTimestamp)) {
      gs.warn('Linear webhook rejected: invalid signature or stale timestamp (delivery ' + request.getHeader('linear-delivery') + ')');
      response.setStatus(401);
      response.setBody({ ok: false });
      return;
    }
  }

  var p = JSON.parse(raw);
  var d = p.data || {};
  var yes = function(name) { return gs.getProperty(name, 'true') == 'true'; };

  // Write a work note (and optional state change) on every incident linked by a field value
  function updateIncidents(field, value, note, change) {
    var gr = new GlideRecord('incident');
    gr.addQuery(field, value);
    gr.query();
    while (gr.next()) {
      if (change) change(gr);
      gr.work_notes = '[Linear] ' + note;
      gr.update();
    }
  }

  try {
    // ---------- Status changes ----------
    if (p.type == 'Issue' && p.action == 'update' && p.updatedFrom && p.updatedFrom.stateId) {
      // Defence in depth: re-read the issue from the API rather than trusting the payload
      var i = lc.gql('query($id:String!){ issue(id:$id){ id identifier url priorityLabel assignee{ name } team{ name } state{ name type } ' +
        'relations{ nodes{ type relatedIssue{ id identifier url state{ name type } } } } } }', { id: d.id }).issue;
      var who = i.assignee ? ', assigned to ' + i.assignee.name : '';
      var head = i.identifier + ' moved to "' + i.state.name + '"';
      var t = i.state.type;

      if (t == 'triage') {
        updateIncidents('u_linear_id', i.id, head + ' (back in Triage).', function(gr) { lc.holdForEngineering(gr); });
      } else if (t == 'backlog' || t == 'unstarted') {
        updateIncidents('u_linear_id', i.id, head + '. Accepted by ' + i.team.name + ', priority ' + i.priorityLabel + who + '. Not started yet.',
          function(gr) { lc.holdForEngineering(gr); });
      } else if (t == 'started') {
        updateIncidents('u_linear_id', i.id, head + '. Engineering is working on it' + who + '.',
          function(gr) { gr.state = 2; gr.hold_reason = ''; });
      } else if (t == 'completed') {
        updateIncidents('u_linear_id', i.id, head + '. Fix delivered. Please review and update the customer. ' + i.url,
          yes('linear.reopen_on_completed') ? function(gr) { lc.reopen(gr); } : null);
      } else if (t == 'canceled' || t == 'duplicate') {
        var dup = null;
        (i.relations.nodes || []).forEach(function(r) { if (r.type == 'duplicate' && !dup) dup = r.relatedIssue; });
        if (dup) {
          // Follow the canonical issue, like Zendesk links moved on merge
          var gr = new GlideRecord('incident');
          gr.addQuery('u_linear_id', i.id);
          gr.query();
          while (gr.next()) {
            lc.linkIncident(dup.id, gr);
            gr.u_linear_id = dup.id;
            gr.u_linear_url = dup.url;
            gr.u_linear_thread_id = lc.createSupportThread(dup.id, gr);
            // The incident now reflects the canonical issue's state
            var ct = dup.state.type;
            if (ct == 'started') { gr.state = 2; gr.hold_reason = ''; }
            else if (ct == 'completed' || ct == 'canceled') { lc.reopen(gr); }
            else { lc.holdForEngineering(gr); }
            gr.work_notes = '[Linear] ' + i.identifier + ' was marked as a duplicate of ' + dup.identifier +
              ' ("' + dup.state.name + '"). This incident now follows ' + dup.identifier + '. ' + dup.url;
            gr.update();
          }
        } else {
          updateIncidents('u_linear_id', i.id, head + '. Closed by engineering without a fix. Back to the support queue. ' + i.url,
            yes('linear.reopen_on_canceled') ? function(gr) { lc.reopen(gr); } : null);
        }
      } else {
        updateIncidents('u_linear_id', i.id, head + '.', null);
      }
    }

    // ---------- Support thread replies ----------
    else if (p.type == 'Comment' && p.action == 'create') {
      var c = lc.gql('query($id:String!){ comment(id:$id){ body parent{ id } user{ name } botActor{ name } issue{ identifier } } }', { id: d.id }).comment;
      // Only replies inside a support thread; skip what ServiceNow itself posted
      if (c && c.parent && !/^\s*\*\*ServiceNow /.test(c.body) && c.body.indexOf(lc.THREAD_MARKER) !== 0) {
        var author = c.user ? c.user.name : (c.botActor ? c.botActor.name : 'Linear');
        updateIncidents('u_linear_thread_id', c.parent.id, author + ' on ' + c.issue.identifier + ': ' + c.body, null);
      }
    }
  } catch (e) {
    gs.error('Linear webhook error: ' + e.message);
  }
  response.setStatus(200);
  response.setBody({ ok: true });
})(request, response);
