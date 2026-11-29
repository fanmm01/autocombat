import copy
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import shutil
import sys
import time
from concurrent.futures import ProcessPoolExecutor

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts/analysis'))
from rating_v3 import prepare,parser
from rating_design import cells,make_ring,fingerprint
from rating_worker import worker_init,run_task


def main():
    reference=ROOT/'archive/artifacts/rating-v3-all-modes-smoke'
    output=ROOT/'archive/artifacts/rating-v3-runtime-verification'
    output.mkdir(parents=True,exist_ok=True)
    args=parser().parse_args(['--source-run',str(reference),'--team-sizes','2','--roster','Y1,Y2,Y3,Y4,Y5,Y6'])
    config,bank=prepare(args)
    (output/'manifest.json').write_text(json.dumps(config,ensure_ascii=False),encoding='utf8')
    snapshot=output/'backend-snapshot';snapshot.mkdir(exist_ok=True)
    for name,sha in config['source_hashes'].items():
        source=reference/'backend-snapshot'/name
        assert hashlib.sha256(source.read_bytes()).hexdigest()==sha
        shutil.copy2(source,snapshot/name)
    shutil.copy2(reference/'backend-snapshot/ai_weights.json',snapshot/'ai_weights.json')
    tasks=[]
    families=set()
    for cell in cells(config).values():
        family=(cell['panel'],cell['suite'],cell['star'])
        if family in families:continue
        families.add(family)
        task=make_ring(config,cell,0,'validate',2)[0]
        tasks.append(task)
        event=copy.deepcopy(task);event['rng_protocol']='event-v1';event['id']=fingerprint({k:v for k,v in event.items() if k!='id'})
        tasks.append(event)
    os.environ['PYTHONHASHSEED']='0'
    expected={};runs=[];started=time.monotonic()
    for workers in (1,4,8):
        order=tasks if workers==1 else list(reversed(tasks))
        with ProcessPoolExecutor(max_workers=workers,mp_context=multiprocessing.get_context('spawn'),
                                 initializer=worker_init,initargs=(str(snapshot),config['source_hashes'],bank)) as pool:
            actual=list(pool.map(run_task,order))
        assert not any(r.get('error') for r in actual),[r for r in actual if r.get('error')]
        stable=lambda r:{k:v for k,v in r.items() if k not in ('elapsed','cpu_seconds')}
        if workers==1:
            expected={r['task']['id']:stable(r) for r in actual}
        mismatch=[r['task']['id'] for r in actual if stable(r)!=expected[r['task']['id']]]
        runs.append(dict(workers=workers,tasks=len(actual),bouts=sum(len(r['bouts']) for r in actual),mismatches=mismatch))
        assert not mismatch,mismatch
    report=dict(passed=True,runs=runs,seconds=time.monotonic()-started,
                scope='Frozen backend; 3 panels, all 7 mode/star families, legacy and event-v1. Sample replay, not a full balance evaluation.')
    (output/'verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
    print(json.dumps(report))


if __name__=='__main__':main()
