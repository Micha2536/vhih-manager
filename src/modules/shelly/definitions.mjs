// Gerätebeschreibung aus hihmodul, siehe LICENSE-hihmodul.
function asBool(v) {
  return v === true || v === "true" || v === 1 || v === "1";
}

function num(v, dflt = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

function getCfg(cfg) {
  const s = cfg?.shelly ?? {};
  return {
    enabled: asBool(s.enabled),
    realtimeWs: s.realtimeWs ?? true,
    pollMs: num(s.pollMs, 5000) ?? 5000,
    devices: Array.isArray(s.devices) ? s.devices : [],
  };
}

function deviceKey(dev) {
  return String(dev?.deviceId || dev?.id || dev?.name || dev?.ip || "").trim();
}

function mkDeviceRef(ip, kind, id) {
  return { kind: "shelly", ip, type: kind, id: Number(id) || 0 };
}

function mkAttr(nodeKey, suffix, name, attrTypeKey, deviceRef, extra = {}) {
  return {
    attrKey: `${nodeKey}|${suffix}`,
    moduleId: "shelly",
    name,
    attrTypeKey,
    deviceRef,
    ...extra,
  };
}

export function buildNodes(cfg) {
  const { devices } = getCfg(cfg);
  const discoveredNodes = [];

  for (const dev of devices) {
    // Pausierte Kanäle behalten ihre Kennungen.
    const ip = String(dev?.ip ?? "").trim();
    if (!ip) continue;

    const key = deviceKey(dev) || ip;
    const nodeKey = `shelly|${key}`;
    const name = dev?.name || dev?.deviceId || ip;

    // One node per Shelly device; multi-channel devices add attributes per channel.
    const profileKey = "CANodeProfileMeteringPlug";

    const switchIds = Array.isArray(dev?.switchIds)
      ? dev.switchIds.map((x) => num(x, null)).filter((x) => Number.isFinite(x))
      : (Number.isFinite(num(dev?.channels, null))
          ? Array.from({ length: Math.max(1, num(dev.channels, 1)) }, (_, i) => i)
          : [num(dev?.switchId, 0) ?? 0]);

    const attrs = [];

    for (const sid of switchIds) {
      const ch = Number(sid) || 0;

      // On/Off
      attrs.push(
        mkAttr(nodeKey, `switch:${ch}:on`, `On (ch${ch})`, "CAAttributeTypeOnOff",
          mkDeviceRef(ip, "switch", ch),
          { unit: "", min: 0, max: 1, step: 1, writable: true }
        )
      );

      // Power split into consumption/production.
      if (asBool(dev?.includePower)) {
        attrs.push(
          mkAttr(nodeKey, `switch:${ch}:pwr_in`, `Power Consumption (ch${ch})`, "CAAttributeTypePowerLoad",
            mkDeviceRef(ip, "pwr_in", ch),
            { unit: "W", min: 0, max: 5000, step: 1, writable: false }
          )
        );
        attrs.push(
          mkAttr(nodeKey, `switch:${ch}:pwr_out`, `Power Production (ch${ch})`, "CAAttributeTypePowerLoad",
            mkDeviceRef(ip, "pwr_out", ch),
            { unit: "W", min: 0, max: 5000, step: 1, writable: false }
          )
        );
      }

      // Energy split into consumption/production.
      if (asBool(dev?.includeEnergy)) {
        attrs.push(
          mkAttr(nodeKey, `switch:${ch}:eng_in`, `Energy Consumption (ch${ch})`, "CAAttributeTypeAccumulatedEnergyUse",
            mkDeviceRef(ip, "eng_in", ch),
            { unit: "Wh", min: 0, max: 1000000000, step: 1, writable: false }
          )
        );
        attrs.push(
          mkAttr(nodeKey, `switch:${ch}:eng_out`, `Energy Production (ch${ch})`, "CAAttributeTypeAccumulatedEnergyUse",
            mkDeviceRef(ip, "eng_out", ch),
            { unit: "Wh", min: 0, max: 1000000000, step: 1, writable: false }
          )
        );
      }
    }

    discoveredNodes.push({
      nodeKey,
      moduleId: "shelly",
      name,
      profileKey,
      attributes: attrs,
    });
  }

  return discoveredNodes;
}
