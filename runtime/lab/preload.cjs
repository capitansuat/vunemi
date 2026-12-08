const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('lab',{command:c=>ipcRenderer.send('lab:command',c),state:fn=>ipcRenderer.on('lab:state',(_e,s)=>fn(s))});
