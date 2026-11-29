"""Offline same-data aggregation and cheap known-truth interval calibration."""
import copy,json,math,random,statistics,sys,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts/analysis'))
from rating_v2 import load_results,block_schedule,summarize,empirical_bernstein
from rating_v3 import claims
from rating_accumulator import Accumulator
from rating_inference import alpha_ledger,stratified_interval
from rating_report import build_report


def main():
    folder=ROOT/'archive/artifacts/rating-v2-20261129-5h'
    config=json.loads((folder/'manifest.json').read_text(encoding='utf8'))
    records=[r for r in load_results(folder) if r['task']['block']<7]
    config.update(anchor_hash='historical',roles={},economy=dict(weight=.7,penalty=10,reference=3),epsilon=3)
    index={}
    for block in range(7):
        buckets={}
        for t in block_schedule(config,block):
            if t['kind']=='comparison':
                key=(t['suite'],t['star'],t['arena'],t['size']);bucket=buckets.setdefault(key,{})
                bucket[t['id']]=len(bucket)
        index[block]=buckets
    converted=[]
    for original in records:
        row=copy.deepcopy(original);task=row['task'];spec=config['specs'][task['suite']]
        task.update(panel='uniform' if task['kind']=='comparison' else 'auxiliary',phase='historical',replica=task['block'],roster=spec['serials'])
        if task['kind']=='comparison':
            task.update(edge=index[task['block']][(task['suite'],task['star'],task['arena'],task['size'])][task['id']],expected_edges=len(spec['serials']))
        converted.append(row)
    old_times=[];new_times=[];errors=[]
    design=dict(alpha_ledger=alpha_ledger(claims(config)),checkpoints=[])
    for trial in range(3):
        started=time.perf_counter()
        for count in (2,4,7):
            old=summarize(config,[r for r in records if r['task']['block']<count],diagnostics=False)
        old_times.append(time.perf_counter()-started)
        acc=Accumulator();started=time.perf_counter();seen=set()
        for count in (2,4,7):
            for r in converted:
                if r['task']['block']<count and r['task']['id'] not in seen:
                    seen.add(r['task']['id']);acc.add(r)
            new=build_report(config,design,acc,historical=True,diagnostics_seconds=0)
        new_times.append(time.perf_counter()-started)
        a={(r['suite'],r['star'],r['serial']):r['score'] for r in old['rows']}
        b={(r['suite'],r['star'],r['serial']):r['score'] for r in new['rows'] if r['panel']=='uniform'}
        errors.append(max(abs(a[k]-b[k]) for k in a))
    assert max(errors)<1e-10
    calibration=[]
    for strata in (2,12):
        for n in (7,32,128):
            old_alpha=.05/1408;new_alpha=.05/(134*3*3*3)
            old_width=[];new_width=[];miss=0;rmse=[]
            for trial in range(500):
                rng=random.Random(3000+trial)
                # Roles fixed true mean .15, independent bounded synthetic ring cells.
                series={str(s):[.5 if rng.random()<.65 else -.5 for _ in range(n)] for s in range(strata)}
                old_bounds=[empirical_bernstein(v,old_alpha) for v in series.values()]
                old_width.append(50*statistics.fmean(hi-lo for _,lo,hi in old_bounds))
                new_est=stratified_interval(series,dict.fromkeys(series,1/strata),new_alpha)
                lo,hi=new_est['interval'];new_width.append(50*(hi-lo))
                miss+=not lo<=.15<=hi;rmse.append((new_est['mean']-.15)**2)
            calibration.append(dict(strata=strata,rings_per_stratum=n,trials=500,
                old_mean_interval_width_score=statistics.fmean(old_width),new_mean_interval_width_score=statistics.fmean(new_width),
                new_misses=miss,rmse_score=50*math.sqrt(statistics.fmean(rmse)),
                scope='Known-truth bounded independent synthetic cells; not observed game balance'))
    report=dict(passed=True,uniform_role_rows=len(a),complete_blocks=list(range(7)),max_score_error=max(errors),
                checkpoints=[2,4,7],old_seconds=old_times,new_seconds=new_times,
                old_median_seconds=statistics.median(old_times),new_median_seconds=statistics.median(new_times),
                calibration=calibration,
                limitations=['Aggregation timings exclude disk load and combat, repeated three times on a shared development machine',
                             'Calibration does not prove coverage assumptions or promise game-level confidence precision',
                             'New ledger reserves three views/two versions/change/three checkpoints; old uses 1408 stratum claims plus time spending'])
    output=ROOT/'archive/artifacts/rating-v3-offline-benchmark';output.mkdir(parents=True,exist_ok=True)
    (output/'verification.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    print(json.dumps(report))


if __name__=='__main__':main()
