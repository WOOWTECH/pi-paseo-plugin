#!/usr/bin/env node
import * as runtime from '../src/runtime.mjs';
import * as host from '../src/host-api.mjs';
import { startSupervisor, supervise } from '../src/supervisor.mjs';
import {healthReport} from '../src/health.mjs';
import {repairSdkDependency} from './repair-sdk-dependency.mjs';
const [action='status',...args]=process.argv.slice(2);
try {
 let result;
 if(action==='postinstall') {
  repairSdkDependency();
  if(process.env.PI_PASEO_SKIP_POSTINSTALL==='1') process.exit(0);
  const {installHost}=await import('./install-host.mjs');
  const installation=await installHost();
  let lifecycle;
  try {lifecycle=await host.lifecycle({action:'install',prepareRuntime:true});}
  catch(error) {
   // npm runs this before the host loads the package. A host whose SDK this process cannot find starts the supervisor
   // itself when it loads the extension, so the installation does not fail for it (the same outcome as a first install
   // that Pi has not registered yet).
   if(error?.code!=='PI_SDK_UNAVAILABLE')throw error;
   lifecycle={phase:'disabled',code:'PI_SDK_UNAVAILABLE'};
  }
  result={...await host.status(),hostInstallation:installation,lifecycle};
 } else if(action==='install'||action==='start'||action==='enable') result=await host.lifecycle({action:'enable'});
 else if(action==='stop'||action==='disable') result=await host.lifecycle({action:'disable'});
 else if(action==='status') result=await host.status();
 else if(action==='health') {result=healthReport(await runtime.status());if(!result.ready)process.exitCode=1;}
 else if(action==='diagnose') result=await runtime.diagnose();
 else if(action==='models') result=await runtime.listModels(args[0]);
 else if(action==='pair') {
  if(!args.includes('--reveal'))throw new Error('Use Pi Web Settings > Plugins, or pair --reveal in a private terminal');
  result=await runtime.pair();
 } else if(action==='acceptance') {result=await runtime.acceptance();if(result?.passed!==true)process.exitCode=1;}
 else if(action==='supervise') {await supervise();process.exit(0);}
 else if(action==='supervisor') result=await startSupervisor();
 else if(action==='install-host') {const {installHost}=await import('./install-host.mjs');result=await installHost();}
 else throw new Error('Use install, status, health, diagnose, models PROVIDER, pair --reveal, acceptance, stop, or install-host');
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
} catch(error) {
 // Never forward provider stderr, config bodies, passwords or pairing links.
 const codes=new Set(['INSTALL_DISK_FULL','INSTALL_PERMISSION_DENIED','INSTALL_MEMORY_EXHAUSTED','COMMAND_FAILED','COMMAND_UNAVAILABLE','COMMAND_TIMEOUT','COMMAND_INTERRUPTED','COMMAND_OUTPUT_LIMIT','HOST_INSTALL_BUSY','COMBINED_ADAPTER_MISMATCH','EXISTING_UI_OVERLAY_MISMATCH','PREBUILT_SOURCE_MISMATCH','OMNIGENT_COORDINATOR_UNAVAILABLE','OMNIGENT_COORDINATOR_INVALID','DAEMON_UNREACHABLE','PROVIDER_AUTH_REQUIRED','PROVIDER_TIMEOUT','RESTART_REQUIRED','CONFIG_INCOMPATIBLE','PAIRING_SECURITY_UNSUPPORTED','DAEMON_RELEASE_UNAVAILABLE','STOP_NOT_CONFIRMED','DAEMON_REPLACED','DAEMON_STILL_PRESENT','RUNTIME_BUSY','LOCK_BUSY','PI_SDK_UNAVAILABLE']);
 const stages=new Set(['source','patch','dependencies','audit','build','prebuilt','promote']);
 const code=codes.has(error?.code)?error.code:'OPERATION_FAILED';
 const hints={INSTALL_DISK_FULL:'Not enough disk space. Free build caches or expand storage, then retry installation.',INSTALL_PERMISSION_DENIED:'The installation directory is not writable.',INSTALL_MEMORY_EXHAUSTED:'The build exhausted memory. Increase available memory or use a verified prebuilt UI.',RUNTIME_BUSY:'Another Agent Connect operation holds the runtime lock; a stop can take more than a minute. Try again when it has finished.',LOCK_BUSY:'Another Agent Connect lifecycle operation is running. Try again when it has finished.',PI_SDK_UNAVAILABLE:'The Pi SDK (@earendil-works/pi-coding-agent) of the Pi or Pi Web host was not found. Start Agent Connect from Pi Web, install the pi CLI globally, or set PI_PASEO_SDK_ROOT to the SDK package directory.'};
 process.stderr.write(JSON.stringify({error:['HostInstallError','UiInstallError','RuntimeError'].includes(error?.name)?error.name:'Error',code,...(stages.has(error?.stage)?{stage:error.stage}:{}),message:hints[code]||(action==='pair'?'Pairing requires a ready managed daemon and Pi Web plugin settings':'Pi Paseo operation failed; see redacted status and diagnostics')})+'\n');
 process.exitCode=1;
}
