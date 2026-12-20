// A small MQTT 3.1.1 client: connect, subscribe, publish (QoS 0), keepalive and reconnect.
// ES5 only, because older TVs run Node 4.4.
'use strict';

var net = require('net');

function bytes(value, encoding) {
    // Node 4.4 has Buffer.from, but it is Uint8Array.from there and does not decode strings.
    return typeof Buffer.alloc === 'function' ? Buffer.from(value, encoding) : new Buffer(value, encoding);
}

function lengthBytes(n) {
    var out = [];
    do {
        var b = n % 128;
        n = Math.floor(n / 128);
        if (n > 0) b = b | 128;
        out.push(b);
    } while (n > 0);
    return bytes(out);
}

function field(text) {
    var body = bytes(String(text), 'utf8');
    return Buffer.concat([bytes([body.length >> 8, body.length & 255]), body]);
}

function packet(type, parts) {
    var body = Buffer.concat(parts);
    return Buffer.concat([bytes([type]), lengthBytes(body.length), body]);
}

// options: host, port, clientId, username, password, keepalive (s), will { topic, payload, retain }
function Client(options) {
    this.options = options;
    this.socket = null;
    this.connected = false;
    this.closed = false;
    this.error = '';
    this.handlers = { connect: [], message: [], close: [] };
    this.buffer = bytes([]);
    this.subscriptions = [];
    this.packetId = 1;
    this.retryDelay = 5000;
    this.retryTimer = null;
    this.pingTimer = null;
    this.lastPong = 0;
    this.open();
}

Client.prototype.on = function (name, fn) { this.handlers[name].push(fn); };

Client.prototype.emit = function (name) {
    var args = Array.prototype.slice.call(arguments, 1);
    this.handlers[name].forEach(function (fn) {
        try { fn.apply(null, args); } catch (e) { /* a handler must not stop the client */ }
    });
};

Client.prototype.open = function () {
    var self = this, o = this.options;
    if (this.closed) return;
    this.buffer = bytes([]);
    var socket = net.connect({ host: o.host, port: o.port || 1883 });
    this.socket = socket;
    // Until the broker accepts the connection (CONNACK), silence means it does not answer.
    socket.setTimeout(15000);
    socket.on('connect', function () {
        var flags = 2;   // clean session
        var payload = [field(o.clientId)];
        if (o.will) {
            flags = flags | 4 | (o.will.retain ? 32 : 0);
            payload.push(field(o.will.topic), field(o.will.payload));
        }
        if (o.username) { flags = flags | 128; payload.push(field(o.username)); }
        if (o.username && o.password) { flags = flags | 64; payload.push(field(o.password)); }
        var keepalive = o.keepalive || 60;
        var header = Buffer.concat([field('MQTT'), bytes([4, flags, keepalive >> 8, keepalive & 255])]);
        socket.write(packet(0x10, [header].concat(payload)));
    });
    socket.on('data', function (chunk) {
        try { self.read(chunk); } catch (e) { self.fail('Unreadable answer from the broker'); }
    });
    socket.on('timeout', function () { self.fail('The broker does not answer'); });
    socket.on('error', function (e) { self.fail(e && e.code === 'ECONNREFUSED' ? 'Connection refused' : String(e && e.message || e)); });
    socket.on('close', function () { self.dropped(); });
};

Client.prototype.read = function (chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 262144) throw new Error('Message too large');
    while (this.buffer.length >= 2) {
        var multiplier = 1, length = 0, pos = 1, b;
        do {
            if (pos >= this.buffer.length) return;
            b = this.buffer[pos++];
            length += (b & 127) * multiplier;
            multiplier *= 128;
        } while (b & 128);
        if (this.buffer.length < pos + length) return;
        var type = this.buffer[0];
        var body = this.buffer.slice(pos, pos + length);
        this.buffer = this.buffer.slice(pos + length);
        this.handle(type, body);
    }
};

Client.prototype.handle = function (type, body) {
    var kind = type >> 4;
    if (kind === 2) {   // CONNACK
        var code = body[1];
        if (code !== 0) {
            var reasons = { 1: 'Protocol version refused', 2: 'Client id refused', 3: 'Broker unavailable', 4: 'User name or password wrong', 5: 'Not authorised' };
            this.fail(reasons[code] || 'Refused by the broker (' + code + ')');
            return;
        }
        if (this.socket) this.socket.setTimeout(0);
        this.connected = true;
        this.error = '';
        this.retryDelay = 5000;
        this.lastPong = Date.now();
        this.startPing();
        if (this.subscriptions.length) this.sendSubscribe(this.subscriptions);
        this.emit('connect');
    } else if (kind === 3) {   // PUBLISH
        var qos = (type >> 1) & 3;
        var topicLength = (body[0] << 8) + body[1];
        var topic = body.slice(2, 2 + topicLength).toString('utf8');
        var at = 2 + topicLength;
        if (qos > 0) {
            var id = body.slice(at, at + 2);
            at += 2;
            if (qos === 1) this.write(packet(0x40, [id]));
        }
        var retained = (type & 1) === 1;
        this.emit('message', topic, body.slice(at).toString('utf8'), retained);
    } else if (kind === 13) {   // PINGRESP
        this.lastPong = Date.now();
    }
};

Client.prototype.startPing = function () {
    var self = this, keepalive = (this.options.keepalive || 60) * 1000;
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(function () {
        if (!self.connected) return;
        if (Date.now() - self.lastPong > keepalive * 1.5) { self.fail('The broker stopped answering'); return; }
        self.write(bytes([0xC0, 0]));
    }, keepalive / 2);
};

Client.prototype.write = function (data) {
    if (!this.socket || this.socket.destroyed) return false;
    try { this.socket.write(data); return true; } catch (e) { return false; }
};

Client.prototype.sendSubscribe = function (topics) {
    var id = this.packetId++;
    if (this.packetId > 65000) this.packetId = 1;
    var parts = [bytes([id >> 8, id & 255])];
    topics.forEach(function (t) { parts.push(field(t), bytes([0])); });
    this.write(packet(0x82, parts));
};

Client.prototype.subscribe = function (topics) {
    var self = this;
    topics.forEach(function (t) { if (self.subscriptions.indexOf(t) < 0) self.subscriptions.push(t); });
    if (this.connected) this.sendSubscribe(topics);
};

Client.prototype.publish = function (topic, payload, retain) {
    if (!this.connected) return false;
    var body = bytes(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
    return this.write(packet(0x30 | (retain ? 1 : 0), [field(topic), body]));
};

Client.prototype.fail = function (message) {
    this.error = message;
    if (this.socket) { try { this.socket.destroy(); } catch (e) { /* already gone */ } }
};

Client.prototype.dropped = function () {
    var self = this, was = this.connected;
    this.connected = false;
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (was) this.emit('close');
    if (this.closed || this.retryTimer) return;
    this.retryTimer = setTimeout(function () {
        self.retryTimer = null;
        self.open();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, 60000);
};

// Leaves on purpose: the broker does not send the will.
Client.prototype.end = function (lastWords) {
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    var socket = this.socket;
    if (!socket) return;
    try {
        if (this.connected && lastWords) this.publish(lastWords.topic, lastWords.payload, lastWords.retain);
        if (this.connected) socket.write(bytes([0xE0, 0]));
        socket.end();
    } catch (e) { /* closing anyway */ }
    setTimeout(function () { try { socket.destroy(); } catch (e) { /* gone */ } }, 1000);
    this.connected = false;
};

module.exports = { Client: Client };
