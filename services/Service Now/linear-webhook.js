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

  // 2. Process the event. Defence in depth: re-read from Linear's API rather than trusting the payload.
  var p = JSON.parse(raw);
  var d = p.data || {};
  try {
    var note = null, newState = null, issueId = null;

    if (p.type == 'Issue' && p.action == 'update' && p.updatedFrom && p.updatedFrom.stateId) {
      var i = lc.gql('query($id:String!){ issue(id:$id){ id identifier url state{ name type } } }', { id: d.id }).issue;
      issueId = i.id;
      var t = i.state.type;
      if (t == 'started') { newState = 2; note = 'Linear ' + i.identifier + ' is now "' + i.state.name + '" — engineering is working on it.'; }
      else if (t == 'completed') { note = 'Fix delivered in Linear (' + i.identifier + ' → ' + i.state.name + '). Please review and update the customer. ' + i.url; }
      else if (t == 'canceled') { note = 'Linear ' + i.identifier + ' was closed as "' + i.state.name + '" by engineering. Back to the support queue. ' + i.url; }
      else { note = 'Linear ' + i.identifier + ' moved to "' + i.state.name + '".'; }
    } else if (p.type == 'Comment' && p.action == 'create') {
      var c = lc.gql('query($id:String!){ comment(id:$id){ body user{ name } botActor{ name } issue{ id identifier } } }', { id: d.id }).comment;
      if (c && c.issue && !/^\s*\*\*ServiceNow /.test(c.body)) { // skip comments that came from ServiceNow
        issueId = c.issue.id;
        var who = c.user ? c.user.name : (c.botActor ? c.botActor.name : 'Linear');
        note = who + ' on ' + c.issue.identifier + ': ' + c.body;
      }
    }

    if (issueId && note) {
      var gr = new GlideRecord('incident');
      gr.addQuery('u_linear_id', issueId);
      gr.query();
      while (gr.next()) {
        gr.work_notes = '[Linear] ' + note;
        if (newState && gr.state < newState) gr.state = newState;
        gr.update();
      }
    }
  } catch (e) {
    gs.error('Linear webhook error: ' + e.message);
  }
  response.setStatus(200);
  response.setBody({ ok: true });
})(request, response);
