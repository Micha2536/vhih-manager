"""One local speech job or one Sonos clip. No user text on the command line."""
import asyncio
import json
import io
import os
import re
from pathlib import Path
import sys
import wave

job = json.load(sys.stdin)
root = Path(os.environ["DATA_DIR"]) / "audio"


def rejection(stage, header, data):
    for obj in (data, header):
        if isinstance(obj, dict):
            for key in ("errorCode", "code"):
                code = obj.get(key)
                if isinstance(code, str) and re.fullmatch(r"ERROR_[A-Z_0-9]{1,60}", code):
                    if code == "ERROR_MISSING_PARAMETERS":
                        # Only expose protocol field names, never the raw reason.
                        reason = str(obj.get("reason", ""))
                        field = re.search(r"\b(householdId|playerId|groupId|appId|name|volume|streamUrl|clipType|priority|correlationId|namespace|command)\b", reason)
                        if field:
                            return stage + ":" + code + ":" + field[1]
                    return stage + ":" + code
    return stage


async def local_info(session):
    # Same application header as the WebSocket, only on the verified LAN player.
    from sonos_websocket.const import API_KEY
    url = f"https://{job['host']}:1443/api/v1/players/local/info"
    try:
        async with asyncio.timeout(2):
            async with session.get(url, headers={"X-Sonos-Api-Key": API_KEY}, ssl=False, allow_redirects=False) as res:
                if res.status != 200:
                    return {}, f"http{res.status}"
                raw = bytearray()
                async for chunk in res.content.iter_chunked(8192):
                    raw.extend(chunk)
                    if len(raw) > 131072:
                        return {}, "invalid"
                info = json.loads(raw)
                return (info, "ok") if isinstance(info, dict) else ({}, "invalid")
    except TimeoutError:
        return {}, "timeout"
    except Exception:
        return {}, "failed"


def capability(player):
    devices = [d for d in player.get("devices") or [] if isinstance(d, dict)]
    if isinstance(player.get("device"), dict):
        devices.append(player["device"])
    values = [d["capabilities"] for d in devices
              if d.get("id", job["uid"]) == job["uid"] and isinstance(d.get("capabilities"), list)]
    if not values and isinstance(player.get("capabilities"), list):
        values.append(player["capabilities"])
    if any("AUDIO_CLIP" in caps for caps in values):
        return "ok"
    return "unsupported" if values else "unknown_caps"


async def send_clip(ws):
    command = {"namespace": "audioClip:1", "command": "loadAudioClip", "playerId": job["uid"]}
    options = {"name": "vHiH Manager", "appId": "org.vhih.manager", "priority": "LOW",
               "clipType": "CUSTOM", "streamUrl": job["url"], "volume": job["volume"]}

    async def once():
        # No automatic retransmission when an acknowledgement may have been lost.
        async with asyncio.timeout(5):
            await ws.ws.send_json([command, options])
            header, data = await ws.ws.receive_json()
        return "ok" if header.get("success") else rejection("rejected", header, data)

    result = await once()
    if result not in ("rejected:ERROR_MISSING_PARAMETERS", "rejected:ERROR_MISSING_PARAMETERS:householdId"):
        return result
    info, status = await local_info(ws.session)
    if info.get("playerId") and info["playerId"] != job["uid"]:
        return "identity"
    household = info.get("householdId")
    if not isinstance(household, str) or not 1 <= len(household) <= 256:
        household = job.get("household")
    if not household:
        return with_info(result, status)
    command["householdId"] = household
    return with_info(await once(), status)


def with_info(result, status):
    if result == "ok" or status == "ok":
        return result
    return result + "|" + status


async def announce():
    import ssl
    from contextlib import suppress
    try:
        from sonos_websocket import SonosWebsocket
    except ImportError:
        return "library"
    ws = SonosWebsocket(job["host"], player_id=job["uid"], household_id=job.get("household"), timeout=4)
    stage = "connect"
    try:
        await ws.connect()
        if job["op"] == "clip":
            stage = "clip"
            return await send_clip(ws)
        stage = "household"
        info, status = await local_info(ws.session)
        if info.get("playerId") and info["playerId"] != job["uid"]:
            return "identity"
        if capability(info) == "ok":
            return "ok"
        local_id = info.get("householdId")
        if not isinstance(local_id, str) or not 1 <= len(local_id) <= 256:
            local_id = None
        ids = list(dict.fromkeys(x for x in (local_id, job.get("household")) if x))
        if not ids:
            ids.append(await ws.get_household_id())
        stage = "groups"
        for household in ids:
            header, data = await ws.send_command({
                "namespace": "groups:1", "command": "getGroups", "householdId": household
            })
            if header.get("success"):
                player = next((p for p in data["players"] if p.get("id") == job["uid"]), None)
                return capability(player) if player else "identity"
            error = rejection(stage, header, data)
            if error != "groups:ERROR_INVALID_OBJECT_ID":
                return error
        return with_info(error, status)
    except Exception as exc:
        # Never pass request headers, URLs or exception text to the panel.
        if stage == "connect":
            while exc:
                if isinstance(exc, ConnectionRefusedError):
                    return "refused"
                if isinstance(exc, TimeoutError):
                    return "timeout"
                if isinstance(exc, ssl.SSLError):
                    return "tls"
                status = getattr(exc, "status", None)
                if isinstance(status, int) and 100 <= status <= 599:
                    return f"http{status}"
                exc = exc.__cause__
        return stage
    finally:
        with suppress(Exception):
            await asyncio.wait_for(ws.close(), timeout=1)


def run():
    if job["op"] in ("clip", "probe"):
        return asyncio.run(announce())
    if job["op"] == "install":
        from piper_tts.download_voices import download_voice
        download_voice(job["voice"], root, force_redownload=job.get("force", False))
        return "ok"
    from piper_tts import PiperVoice
    import numpy as np
    try:
        voice = PiperVoice.load(str(root / (job["voice"] + ".onnx")))
    except Exception:
        return "model"
    raw = io.BytesIO()
    with wave.open(raw, "wb") as out:
        voice.synthesize_wav(job["text"], out)
    raw.seek(0)
    with wave.open(raw, "rb") as wav:
        rate = wav.getframerate()
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
    if not samples.size or not samples.any():
        return "silent"
    # Same PCM format for both voices. Render in blocks to bound memory on the Pi.
    with wave.open(str(root / job["file"]), "wb") as out:
        out.setparams((1, 2, 44100, 0, "NONE", "not compressed"))
        length = round(samples.size * 44100 / rate)
        for start in range(0, length, 44100):
            pos = np.arange(start, min(start + 44100, length)) * (rate / 44100)
            left = pos.astype(np.int64)
            right = np.minimum(left + 1, samples.size - 1)
            frac = pos - left
            pcm = samples[left] * (1 - frac) + samples[right] * frac
            out.writeframesraw(np.rint(pcm).astype("<i2").tobytes())
    return "ok"


try:
    print(run())
except Exception:
    print("failed")
