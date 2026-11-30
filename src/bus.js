// Tiny event hub so modules can talk to the dashboard without circular requires.
const { EventEmitter } = require('events');
const bus = new EventEmitter();
bus.setMaxListeners(50);

/** Push an event to every connected dashboard. */
bus.toDashboard = (event) => bus.emit('dashboard', event);

module.exports = bus;
