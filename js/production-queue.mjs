/** Sequential, explicit queue. No retries or resumptions are automatic. */
export class ProductionQueue {
  constructor({run,onChange=()=>{}}) {this.run=run;this.onChange=onChange;this.jobs=[];this.running=false;this.paused=false;this.serial=0;this.currentAbort=null;}
  emit(){this.onChange(this.jobs.map(job=>({...job})),{running:this.running,paused:this.paused});}
  add(items){
    const key = item => JSON.stringify([item.line_id,item.fingerprint,Boolean(item.recover_only),item.recover_only?item.operation_id:null]);
    const pending = new Set(this.jobs.filter(job=>['queued','running'].includes(job.status)).map(key));
    for(const item of items){
      const identity = key(item);
      if(pending.has(identity))continue;
      pending.add(identity);
      this.jobs.push({...item,job_id:++this.serial,status:'queued',error:'',uncertain:false});
    }
    this.emit();
  }
  async start(onlyJobId=null, checkCurrent){
    if(this.running)return;
    // Starting authorizes this snapshot, not jobs the editor may enqueue mid-run.
    const batch=this.jobs.filter(job=>job.status==='queued'&&(onlyJobId===null||job.job_id===onlyJobId));
    this.running=true;this.paused=false;this.emit();
    try{
      for(const job of batch){
        if(this.paused)break;
        if(job.status!=='queued')continue;
        job.status='running';this.currentAbort=new AbortController();this.emit();
        try{
          if(checkCurrent)await this.run(job,this.currentAbort.signal,checkCurrent);
          else await this.run(job,this.currentAbort.signal);
          checkCurrent?.();
          job.status='done';
        }
        catch(error){job.status=error.code==='STALE'?'stale':error.name==='AbortError'?'uncertain':'failed';job.error=error.message;job.uncertain=Boolean(error.uncertain)||error.name==='AbortError';}
        this.currentAbort=null;this.emit();
        if(onlyJobId!==null){this.paused=this.jobs.some(item=>item.status==='queued');break;}
        // Quota/rate-limit/uncertain/provider failures pause the rest to avoid consuming more.
        if(['failed','uncertain'].includes(job.status)){this.paused=true;break;}
      }
      if(onlyJobId===null&&this.jobs.some(job=>job.status==='queued'))this.paused=true;
    }finally{this.running=false;this.emit();}
  }
  pause(){this.paused=true;this.emit();}
  cancelPending(){for(const job of this.jobs)if(job.status==='queued')job.status='cancelled';this.paused=true;this.emit();}
  retry(job_id,newOperationId){const old=this.jobs.find(job=>job.job_id===job_id);if(!old||!['failed','uncertain','stale','cancelled'].includes(old.status))throw new Error('该任务不能重试');this.add([{...old,operation_id:newOperationId,job_id:undefined,status:undefined,error:undefined,uncertain:false}]);}
}
