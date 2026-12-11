// SPDX-License-Identifier: MIT
// Bluetooth devices through BlueZ on the system bus: find a paired device by its address,
// connect or disconnect it, and follow its Connected state.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const BUS = 'org.bluez';
const DEVICE = 'org.bluez.Device1';
const CONNECT_TIMEOUT_MS = 30000;

// The Bluetooth address in a PipeWire device name (bluez_output.AC:80:0A:91:F0:82, or
// bluez_output.AC_80_0A_91_F0_82.1 in headset mode) as AC:80:0A:91:F0:82, or null.
export function bluetoothAddress(name) {
    const m = /^bluez_(?:output|input)\.([0-9A-Fa-f]{2}(?:[:_][0-9A-Fa-f]{2}){5})/.exec(name ?? '');
    return m ? m[1].replace(/_/g, ':').toUpperCase() : null;
}

function call(path, iface, method, timeout = -1) {
    return new Promise((resolve, reject) => {
        Gio.DBus.system.call(BUS, path, iface, method, null, null, Gio.DBusCallFlags.NONE, timeout, null,
            (connection, result) => {
                try {
                    resolve(connection.call_finish(result));
                } catch (e) {
                    reject(e);
                }
            });
    });
}

// The message of a D-Bus error without its "GDBus.Error:org.bluez.Error.Failed: " prefix.
export function errorText(e) {
    if (e instanceof GLib.Error && Gio.DBusError.is_remote_error(e))
        Gio.DBusError.strip_remote_error(e);
    return e.message;
}

export class Bluetooth {
    constructor() {
        this._listeners = new Map();
        // One subscription for every device's Connected changes, handed to the rows that watch it.
        this._subscription = Gio.DBus.system.signal_subscribe(BUS, 'org.freedesktop.DBus.Properties',
            'PropertiesChanged', null, DEVICE, Gio.DBusSignalFlags.NONE,
            (_connection, _sender, path, _iface, _signal, params) => {
                const [, changed] = params.deepUnpack();
                if (!('Connected' in changed))
                    return;
                const connected = changed.Connected.deepUnpack();
                for (const callback of [...this._listeners.get(path) ?? []])
                    callback(connected);
            });
    }

    destroy() {
        Gio.DBus.system.signal_unsubscribe(this._subscription);
        this._listeners.clear();
    }

    // The paired device with this address: {path, connected}, or null.
    async find(address) {
        const [objects] = (await call('/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects')).deepUnpack();
        for (const [path, interfaces] of Object.entries(objects)) {
            const device = interfaces[DEVICE];
            if (device?.Address?.deepUnpack().toUpperCase() === address && device.Paired?.deepUnpack())
                return {path, connected: device.Connected.deepUnpack()};
        }
        return null;
    }

    // Calls `callback(connected)` when the device at `path` connects or disconnects. Returns a
    // function that stops it.
    watch(path, callback) {
        if (!this._listeners.has(path))
            this._listeners.set(path, new Set());
        this._listeners.get(path).add(callback);
        return () => this._listeners.get(path)?.delete(callback);
    }

    connect(path) {
        return call(path, DEVICE, 'Connect', CONNECT_TIMEOUT_MS);
    }

    disconnect(path) {
        return call(path, DEVICE, 'Disconnect', CONNECT_TIMEOUT_MS);
    }
}
