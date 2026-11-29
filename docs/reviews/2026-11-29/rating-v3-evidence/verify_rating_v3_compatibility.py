import hashlib,json,multiprocessing,os,shutil,sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts/analysis'))
from rating_v3 import prepare,parser
from rating_design import cells,make_ring
from rating_worker import worker_init,run_task
from rating_v2 import _worker_init,run_task as run_v2


def main():
    reference=ROOT/'archive/artifacts/rating-v3-all-modes-smoke'
    output=ROOT/'archive/artifacts/rating-v3-v2-compatibility'
    output.mkdir(parents=True,exist_ok=True)
    config,bank=prepare(parser().parse_args(['--source-run',str(reference),'--team-sizes','2','--roster','Y1,Y2,Y3,Y4,Y5,Y6']))
    (output/'manifest.json').write_text(json.dumps(config),encoding='utf8')
    snapshot=output/'backend-snapshot';snapshot.mkdir(exist_ok=True)
    for name,sha in config['source_hashes'].items():
        src=reference/'backend-snapshot'/name
        assert hashlib.sha256(src.read_bytes()).hexdigest()==sha
        shutil.copy2(src,snapshot/name)
    shutil.copy2(reference/'backend-snapshot/ai_weights.json',snapshot/'ai_weights.json')
    tasks=[];seen=set()
    for cell in cells(config).values():
        if cell['panel']!='uniform' or (cell['suite'],cell['star']) in seen:continue
        seen.add((cell['suite'],cell['star']));tasks.append(make_ring(config,cell,0,'validate',2)[0])
    os.environ['PYTHONHASHSEED']='0'
    with ProcessPoolExecutor(max_workers=2,mp_context=multiprocessing.get_context('spawn'),initializer=_worker_init,initargs=(str(snapshot),config['source_hashes'])) as p:
        old=list(p.map(run_v2,tasks))
    with ProcessPoolExecutor(max_workers=2,mp_context=multiprocessing.get_context('spawn'),initializer=worker_init,initargs=(str(snapshot),config['source_hashes'],bank)) as p:
        new=list(p.map(run_task,tasks))
    mismatches=[]
    for a,b in zip(old,new):
        assert not a.get('error') and not b.get('error'),(a,b)
        if any(a[k]!=b[k] for k in ['task','bouts','delta','natural_delta']):mismatches.append(a['task']['id'])
    assert not mismatches,mismatches
    report=dict(passed=True,tasks=len(tasks),bouts_per_adapter=sum(len(r['bouts']) for r in old),mismatches=mismatches,
                scope='Legacy RNG: same seven uniform mode/star fixtures, frozen backend; v2 and v3 battle outputs identical')
    (output/'verification.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report))


if __name__=='__main__':main()
