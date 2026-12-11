var LinearClient = Class.create();
LinearClient.prototype = {
  initialize: function() {},

  // ---------- Authentication ----------
  // Method B when client ID + secret are set, otherwise Method A (personal API key)
  _oauthReady: function() {
    return !!(gs.getProperty('linear.oauth_client_id') && gs.getProperty('linear.oauth_client_secret'));
  },

  _authHeader: function(forceRefresh) {
    var clientId = gs.getProperty('linear.oauth_client_id');
    if (!this._oauthReady()) return gs.getProperty('linear.api_key');
    var token = gs.getProperty('linear.oauth_token');
    var exp = parseInt(gs.getProperty('linear.oauth_token_expires', '0'), 10);
    var now = new GlideDateTime().getNumericValue();
    // Renew if missing or less than 24h left (client_credentials tokens last 30 days, no refresh token)
    if (forceRefresh || !token || now > exp - 24 * 3600 * 1000) {
      token = this._fetchToken(clientId);
    }
    return 'Bearer ' + token;
  },

  _fetchToken: function(clientId) {
    var rm = new sn_ws.RESTMessageV2();
    rm.setEndpoint('https://api.linear.app/oauth/token');
    rm.setHttpMethod('post');
    rm.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
    rm.setRequestBody('grant_type=client_credentials' +
      '&client_id=' + encodeURIComponent(clientId) +
      '&client_secret=' + encodeURIComponent(gs.getProperty('linear.oauth_client_secret')) +
      '&scope=' + encodeURIComponent(gs.getProperty('linear.oauth_scopes', 'read,write,customer:read,customer:write')));
    var res = rm.execute();
    var body = JSON.parse(res.getBody() || '{}');
    if (res.getStatusCode() != 200 || !body.access_token) {
      throw new Error('Linear OAuth token request failed (' + res.getStatusCode() + '): ' + (body.error_description || body.error || ''));
    }
    var expires = new GlideDateTime().getNumericValue() + (body.expires_in || 30 * 24 * 3600) * 1000;
    this._setProp('linear.oauth_token', body.access_token, true);
    this._setProp('linear.oauth_token_expires', String(expires), false);
    return body.access_token;
  },

  _setProp: function(name, value, secret) {
    var p = new GlideRecord('sys_properties');
    if (!p.get('name', name)) { p.initialize(); p.name = name; p.type = secret ? 'password2' : 'string'; }
    if (secret) p.value.setDisplayValue(value); else p.value = value;
    p.update();
  },

  // ---------- GraphQL ----------
  gql: function(query, variables, _retried) {
    var rm = new sn_ws.RESTMessageV2();
    rm.setEndpoint('https://api.linear.app/graphql');
    rm.setHttpMethod('post');
    rm.setRequestHeader('Content-Type', 'application/json');
    rm.setRequestHeader('Authorization', this._authHeader(false));
    rm.setRequestBody(JSON.stringify({ query: query, variables: variables || {} }));
    var res = rm.execute();
    if (res.getStatusCode() == 401 && !_retried && this._oauthReady()) {
      this._authHeader(true); // token revoked or expired: get a new one and retry once
      return this.gql(query, variables, true);
    }
    var body = JSON.parse(res.getBody() || '{}');
    if (res.getStatusCode() != 200 || body.errors) {
      throw new Error('Linear API ' + res.getStatusCode() + ': ' + JSON.stringify(body.errors || body));
    }
    return body.data;
  },

  // ---------- Webhook verification (Method B) ----------
  // Linear sends hex in Linear-Signature; SncAuthentication.encode returns Base64.
  // GlideCertificateEncryption.generateMac did NOT return the expected HMAC with a text key.
  verifyWebhook: function(rawBody, signatureHex) {
    var secret = gs.getProperty('linear.webhook_secret');
    if (!secret || !signatureHex || !rawBody) return false;
    var expected = SncAuthentication.encode(rawBody, secret, 'HmacSHA256') + '';
    var given = this._hexToBase64((signatureHex + '').trim().toLowerCase());
    if (!given || expected.length != given.length) return false;
    var diff = 0; // constant-time comparison
    for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
    return diff === 0;
  },

  // Reject deliveries more than 60 seconds away from now (replay protection)
  isFresh: function(webhookTimestamp) {
    var ts = parseInt(webhookTimestamp, 10);
    if (isNaN(ts)) return false;
    return Math.abs(new GlideDateTime().getNumericValue() - ts) <= 60 * 1000;
  },

  _hexToBase64: function(hex) {
    if (!/^[0-9a-f]*$/.test(hex) || hex.length % 2) return null;
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var bytes = [];
    for (var i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.substr(i, 2), 16));
    var out = '';
    for (var j = 0; j < bytes.length; j += 3) {
      var n = (bytes[j] << 16) | ((bytes[j + 1] || 0) << 8) | (bytes[j + 2] || 0);
      out += chars.charAt((n >> 18) & 63) + chars.charAt((n >> 12) & 63) +
        (j + 1 < bytes.length ? chars.charAt((n >> 6) & 63) : '=') +
        (j + 2 < bytes.length ? chars.charAt(n & 63) : '=');
    }
    return out;
  },

  // ---------- Connector helpers (Zendesk-style constructs) ----------

  THREAD_MARKER: '**Support thread · ServiceNow ',

  incidentUrl: function(inc) {
    return gs.getProperty('glide.servlet.uri') + 'incident.do?sys_id=' + inc.getUniqueValue();
  },

  // Link an incident to an issue (link attachment, like a Zendesk ticket link). Idempotent per issue + URL.
  linkIncident: function(issueId, inc) {
    this.gql('mutation($i:AttachmentCreateInput!){ attachmentCreate(input:$i){ success } }', { i: {
      issueId: issueId, url: this.incidentUrl(inc), title: 'ServiceNow ' + inc.number,
      subtitle: inc.short_description + '',
      metadata: { sys_id: inc.getUniqueValue(), number: inc.number + '' } } });
  },

  // The only comment thread shared with support. Everything outside it stays internal to engineering.
  createSupportThread: function(issueId, inc) {
    var body = this.THREAD_MARKER + inc.number + '**\n\n' +
      'Replies in this thread are shared with the support agent as ServiceNow work notes. ' +
      'Comments outside this thread stay internal to engineering.';
    return this.gql('mutation($i:CommentCreateInput!){ commentCreate(input:$i){ comment{ id } } }',
      { i: { issueId: issueId, body: body } }).commentCreate.comment.id;
  },

  // Customer from the incident: company, then caller e-mail domain, then linear.default_customer.
  customerFor: function(inc) {
    var name = (inc.company.getDisplayValue() + '').trim();
    var email = (inc.caller_id.email + '').toLowerCase();
    var domain = email.indexOf('@') > -1 ? email.split('@')[1] : '';
    if (/^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail|example)\./.test(domain)) domain = '';
    if (!name) name = gs.getProperty('linear.default_customer', '');
    if (!name && domain) name = domain;
    return { name: name, domain: domain };
  },

  addCustomerRequest: function(issueId, inc) {
    var cu = this.customerFor(inc);
    if (!cu.name) return;
    var found = this.gql('query($n:String!){ customers(filter:{name:{eqIgnoreCase:$n}}){ nodes{ id } } }', { n: cu.name }).customers.nodes;
    var cid;
    if (found.length) { cid = found[0].id; }
    else {
      var input = { name: cu.name };
      if (cu.domain) input.domains = [cu.domain];
      cid = this.gql('mutation($i:CustomerCreateInput!){ customerCreate(input:$i){ customer{ id } } }', { i: input }).customerCreate.customer.id;
    }
    this.gql('mutation($i:CustomerNeedCreateInput!){ customerNeedCreate(input:$i){ success } }', { i: {
      customerId: cid, issueId: issueId,
      body: '> ' + ((inc.description + '') || (inc.short_description + '')).replace(/\n/g, '\n> ') + '\n\n' +
        '— ' + inc.caller_id.getDisplayValue() + ', ServiceNow ' + inc.number + ' (' + this.incidentUrl(inc) + ')' } });
  },

  // Put the incident on hold while engineering owns the work.
  holdForEngineering: function(gr) {
    gr.state = 3; // On Hold
    gr.hold_reason = gs.getProperty('linear.hold_reason', '');
  },

  // Zendesk-style "reopen": hand the incident back to the agent.
  reopen: function(gr) {
    gr.state = parseInt(gs.getProperty('linear.reopen_state', '2'), 10); // 2 = In Progress
    gr.hold_reason = '';
  },

  type: 'LinearClient'
};
