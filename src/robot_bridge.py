"""Private JSON-lines channel between the panel and python-roborock."""
import asyncio
import base64
import secrets
import contextlib
import hashlib
import json
import logging
import math
import os
from pathlib import Path
import sys
import tempfile
import time

from roborock.data import UserData
from roborock.devices.device_manager import UserParams, create_device_manager
from roborock.web_api import RoborockApiClient

SESSION = Path(os.environ.get("DATA_DIR", "data")) / "roborock.json"
CLEANING = {"cleaning", "spot_cleaning", "segment_cleaning", "zoned_cleaning", "sweeping",
            "mopping", "sweep_and_mop", "robot_status_mopping", "segment_mopping", "zoned_mopping",
            "clean_mop_cleaning", "clean_mop_mopping", "segment_clean_mop_cleaning",
            "segment_clean_mop_mopping", "zoned_clean_mop_cleaning", "zoned_clean_mop_mopping"}
V1 = {"start": "app_start", "pause": "app_pause", "stop": "app_stop", "dock": "app_charge"}


def key(device):
    return hashlib.sha256(device.duid.encode()).hexdigest()


def enum(value):
    return str(getattr(value, "name", value)).lower() if value is not None else ""


def number(value, divisor=1):
    if isinstance(value, (int, float)) and math.isfinite(value) and value >= 0:
        return round(value / divisor, 2)
    return None


async def status(device):
    v1 = device.v1_properties
    if v1:
        await v1.status.refresh()
        s = v1.status
    else:
        await device.b01_q10_properties.refresh()
        await asyncio.sleep(.35)
        s = device.b01_q10_properties.status
    state = enum(s.state if v1 else s.status)
    if not device.is_connected or not state or state == "unknown":
        raise RuntimeError("offline")
    fault = enum(getattr(s, "error_code_name", None) or getattr(s, "fault", None))
    return dict(state=state, cleaning=state in CLEANING,
                battery=number(getattr(s, "battery", None)),
                minutes=number(getattr(s, "clean_time", None), 60 if v1 else 1),
                area=number(getattr(s, "clean_area", None), 1000000 if v1 else 1),
                fault="" if fault in ("none", "no_error", "no error", "unknown", "0", "-1") else fault[:70])


async def command(device, action):
    if action not in V1:
        raise ValueError()
    if device.v1_properties:
        v1 = device.v1_properties
        method = V1[action]
        if action == "start":
            await v1.status.refresh()
            if enum(v1.status.state) == "paused":
                method = {"zone_clean_not_complete": "resume_zoned_clean",
                          "segment_clean_not_complete": "resume_segment_clean"}.get(
                              enum(getattr(v1.status, "in_cleaning", None)), method)
        await v1.command.send(method)
    else:
        q = device.b01_q10_properties
        if action == "start":
            if enum(q.status.status) == "paused":
                await q.vacuum.resume_clean()
            else:
                await q.vacuum.start_clean()
        elif action == "stop":
            await q.vacuum.stop_clean()
        elif action == "pause":
            await q.vacuum.pause_clean()
        else:
            await q.vacuum.return_to_dock()


def modes(v1):
    return [m.value for m in v1.status.cleaning_mode_options]


def room_list(v1):
    return {int(r.segment_id): (str(r.iot_id), r.raw_name or f"Raum {r.segment_id}")
            for r in v1.rooms.rooms or [] if int(r.segment_id) > 0}


def map_geometry(content):
    points = content.map_data.calibration()
    width, height = content.map_data.image.data.size
    a, b, c = points
    # Only accept unrotated maps. The PNG's Y axis points downwards.
    if a["map"]["y"] != b["map"]["y"] or a["map"]["x"] != c["map"]["x"]:
        raise ValueError()
    def axis(p, k):
        factor = (p["vacuum"][k]-a["vacuum"][k]) / (p["map"][k]-a["map"][k])
        return a["vacuum"][k]-factor*a["map"][k], factor
    return (width, height, axis(b, "x"), axis(c, "y"))


def zone_rect(geometry, rect):
    w, h, (ox, sx), (oy, sy) = geometry
    if not isinstance(rect, list) or len(rect) != 4 or any(type(i) is not int for i in rect):
        raise ValueError()
    x, y, u, v = rect
    if not (0 <= x < u <= w and 0 <= y < v <= h):
        raise ValueError()
    left, right = sorted(round(ox + i*sx) for i in (x, u))
    bottom, top = sorted(round(oy + i*sy) for i in (y, v))
    if min(left, bottom) < 0 or max(right, top) > 51200 or min(right-left, top-bottom) < 500:
        raise ValueError()
    return [left, bottom, right, top, 1]


async def read_rooms(v1):
    for attempt in range(2):
        try:
            await asyncio.wait_for(v1.rooms.refresh(), 6)
            rooms = room_list(v1)
            if rooms:
                return rooms
        except Exception:
            pass
        if not attempt:
            await asyncio.sleep(.5)
    return {}


async def selection(v1, plans, key):
    await v1.status.refresh()
    floor = v1.status.current_map
    rooms = await read_rooms(v1)
    geometry, image = None, None
    if floor is not None:
        for attempt in range(2):
            try:
                await asyncio.wait_for(v1.map_content.refresh(), 10 if not attempt else 5)
                g = map_geometry(v1.map_content)
                png = v1.map_content.image_content
                if png and len(png) <= 5000000 and g[0]*g[1] <= 16000000:
                    image = base64.b64encode(png).decode("ascii")
                    geometry = g
                    break
            except Exception:
                pass
            if not attempt:
                await asyncio.sleep(.5)
    token = secrets.token_hex(16)
    plans[key] = (token, time.monotonic(), floor, rooms, geometry)
    markers = {}
    if geometry:
        w, h, (ox, sx), (oy, sy) = geometry
        for i, room in (getattr(v1.map_content.map_data, "rooms", None) or {}).items():
            with contextlib.suppress(AttributeError, TypeError, ValueError, ZeroDivisionError):
                x = room.pos_x if room.pos_x is not None else (room.x0 + room.x1) / 2
                y = room.pos_y if room.pos_y is not None else (room.y0 + room.y1) / 2
                px, py = round((x-ox)/sx), round((y-oy)/sy)
                if 0 <= px < w and 0 <= py < h:
                    markers[i] = [px, py]
    return dict(token=token, floor=floor, geometry=geometry, markers=markers,
                rooms=[dict(id=i, name=r[1]) for i, r in rooms.items()],
                image=image, modes=modes(v1), current=v1.status.current_cleaning_mode_name)


async def clean_selection(v1, plans, key, msg):
    saved = msg.get("op") == "program"
    saving = msg.get("op") == "save"
    if saved:
        floor, geometry = msg["floor"], None
        rooms = {i: (uid, name) for i, uid, name in msg["rooms"]}
    else:
        plan = plans.get(key)
        if not plan or msg.get("token") != plan[0] or time.monotonic()-plan[1] > 600:
            return dict(problem="expired")
        if not saving:
            del plans[key]
        _, _, floor, rooms, geometry = plan
    await v1.status.refresh()
    if floor != v1.status.current_map:
        return dict(problem="map" if saved else "expired")
    if not saving:
        state = enum(v1.status.state)
        if state == "charger_disconnected":
            if enum(getattr(v1.status, "error_code", None)) not in {"", "0", "none"}:
                return dict(problem="fault")
            if enum(getattr(v1.status, "in_cleaning", None)) not in {"", "0", "complete"}:
                return dict(problem="busy")
        elif state not in {"idle", "charging", "charging_complete", "sleeping", "waiting_to_charge"}:
            return dict(problem="busy")
    scope, values, mode = msg["scope"], msg["values"], msg["mode"]
    if saved and mode and mode not in modes(v1):
        return dict(problem="mode")
    if not isinstance(values, list) or (mode and mode not in modes(v1)):
        raise ValueError()
    if scope == "all" and not values:
        action, params = "app_start", None
    elif scope == "rooms" and 1 <= len(values) <= 32:
        latest = await read_rooms(v1)
        if saved and not latest:
            return dict(problem="no_rooms")
        if any(type(i) is not int or i not in rooms or rooms[i] != latest.get(i) for i in values) or len(set(values)) != len(values):
            return dict(problem="rooms" if saved else "expired")
        action, params = "app_segment_clean", [{"segments": values, "repeat": 1}]
    elif scope == "zones" and saved and 1 <= len(values) <= 5 and floor is not None:
        for rect in values:
            if len(rect) != 4 or any(type(i) is not int or not 0 <= i <= 51200 for i in rect):
                raise ValueError()
            if min(rect[2]-rect[0], rect[3]-rect[1]) < 500:
                raise ValueError()
        action, params = "app_zoned_clean", [rect + [1] for rect in values]
    elif scope == "zones" and geometry and 1 <= len(values) <= 5:
        try:
            params = [zone_rect(geometry, rect) for rect in values]
        except ValueError:
            return dict(problem="zone")
        action = "app_zoned_clean"
    else:
        raise ValueError()
    if saving:
        if floor is None and scope != "all":
            return dict(problem="expired")
        return dict(program=dict(scope=scope, floor=floor, mode=mode,
                                 values=[r[:4] for r in params] if scope == "zones" else values,
                                 rooms=[[i, *rooms[i]] for i in values] if scope == "rooms" else []))
    if mode and mode != v1.status.current_cleaning_mode_name:
        await v1.status.set_cleaning_mode(mode)
    await v1.command.send(action, params=params)
    return dict(ok=True)


class Bridge:
    def __init__(self):
        self.manager = self.pending = None
        self.lock = asyncio.Lock()
        self.locks = {}
        self.plans = {}
        self.retry = 0

    async def close(self):
        manager, self.manager = self.manager, None
        if manager:
            with contextlib.suppress(Exception):
                await manager.close()

    async def setup(self, msg):
        op = msg["op"]
        if op == "code":
            client = RoborockApiClient(username=msg["email"])
            await client.request_code_v4()
            self.pending = (client, msg["email"], time.monotonic())
            return {}
        if op == "login":
            client, email, created = self.pending
            if time.monotonic() - created > 600:
                raise ValueError()
            user = await client.code_login_v4(msg["code"], country=await client.country,
                                              country_code=await client.country_code)
            data = dict(email=email, base_url=await client.base_url, user_data=user.as_dict())
            if not UserData.from_dict(data["user_data"]):
                raise ValueError()
            with tempfile.NamedTemporaryFile(dir=SESSION.parent, mode="w", delete=False) as tmp:
                try:
                    json.dump(data, tmp)
                    tmp.flush()
                    os.fsync(tmp.fileno())
                    os.replace(tmp.name, SESSION)
                finally:
                    Path(tmp.name).unlink(missing_ok=True)
            self.pending = None
            self.plans.clear()
            self.retry = 0
            await self.close()
            return {}
        if not self.manager:
            if time.monotonic() < self.retry and op != "search":
                raise RuntimeError()
            self.retry = time.monotonic() + 60
            data = json.loads(SESSION.read_text())
            params = UserParams(username=data["email"], user_data=UserData.from_dict(data["user_data"]),
                                base_url=data["base_url"])
            self.manager = await create_device_manager(params, prefer_cache=False)
        elif op == "search":
            await self.manager.discover_devices(prefer_cache=False)
        devices = {key(d): d for d in await self.manager.get_devices()
                   if d.v1_properties or d.b01_q10_properties}
        if op == "search":
            return {"devices": [dict(key=k, name=str(d.name or "Roborock")[:60],
                                     model=str(d.product.model or "Roborock")[:80])
                                for k, d in devices.items()]}
        return devices[msg["key"]]

    async def run(self, msg):
        async with self.lock:
            device = await self.setup(msg)
        if isinstance(device, dict):
            return device
        async with self.locks.setdefault(msg["key"], asyncio.Lock()):
            if msg["op"] == "status":
                return await status(device)
            if msg["op"] in ("selection", "clean", "save", "program"):
                if not device.v1_properties:
                    return dict(problem="protocol")
                if msg["op"] == "selection":
                    return await selection(device.v1_properties, self.plans, msg["key"])
                return await clean_selection(device.v1_properties, self.plans, msg["key"], msg)
            await command(device, msg["op"])
            return {}


async def main():
    bridge = Bridge()
    tasks = set()

    async def respond(msg):
        try:
            timeout = 40 if msg["op"] in ("status", "code", "login", "search", "selection", "clean", "save", "program") else 10
            result = await asyncio.wait_for(bridge.run(msg), timeout)
            response = {"id": msg["id"], "result": result}
        except asyncio.TimeoutError:
            response = {"id": msg["id"], "result": {"problem": "timeout"}} if msg["op"] == "program" else {"id": msg["id"], "error": True}
        except Exception:
            # Never forward SDK exceptions, URLs or account data to logs or panel.
            response = {"id": msg["id"], "error": True}
        print(json.dumps(response), flush=True)

    while line := await asyncio.to_thread(sys.stdin.readline):
        task = asyncio.create_task(respond(json.loads(line)))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
    for task in list(tasks):
        task.cancel()
    await bridge.close()


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    asyncio.run(main())
