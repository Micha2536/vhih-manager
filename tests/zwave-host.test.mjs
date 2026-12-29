import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {waveHost} from '../src/zwave-host.mjs';

test('Z-Wave · nur vorbereitete Installation auslösen und Doppelklick blockieren',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vhih-zui-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const api=waveHost(dir);
  assert.throws(()=>api.install());
  fs.writeFileSync(path.join(dir,'zwave-address'),'192.168.1.40');
  assert.throws(()=>api.install());
  fs.writeFileSync(path.join(dir,'zwave-prepared'),'/dev/serial/by-id/usb-Test-if00');
  assert.ok(api.install().requested);
  assert.throws(()=>api.install(),/bereits/);
  assert.match(fs.readFileSync(path.join(dir,'zwave-request'),'utf8'),/^\d+$/);
});
test('Z-Wave · vorhandene Container und belegte Ports sperren Installation',()=>{
  const result=spawnSync('bash',['-c',`
    . ./zwave-host.sh
    DOCKER=(mock)
    mock(){ echo "$existingTest"; }
    ss(){ echo "$busyTest"; }
    systemctl(){ return 1; }
    busyTest=''
    existingTest='other ghcr.io/zwave-js/zwave-js-ui:11.28.1'
    if zui_check; then exit 10; fi
    existingTest='zwave-js-ui custom'
    if zui_check; then exit 11; fi
    existingTest='manager bridge'
    busyTest='LISTEN 0 128 0.0.0.0:3000'
    if zui_check; then exit 12; fi
    busyTest=''
    zui_check
    if zui_install /dev/null 192.168.1.40; then exit 13; fi
  `],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr+result.stdout);
});
