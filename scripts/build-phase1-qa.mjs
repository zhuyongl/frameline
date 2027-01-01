import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {Workbook,SpreadsheetFile,FileBlob} from "@oai/artifact-tool";
const base = fileURLToPath(new URL("../data/phase1-qa/", import.meta.url));
const out = base + "generated/";
const file = out + "FrameLine-Phase1.xlsx";
const {cases,dev}=JSON.parse(await fs.readFile(base+"rows.json","utf8"));
const wb=Workbook.create({defaultFont:"Helvetica Neue"});
const [home,a,i,d,p,bugs]=["验收概览","Android","iOS","开发复核","性能记录","问题记录"].map(x=>wb.worksheets.add(x));
const font={name:"Helvetica Neue",size:10,color:"#1E3044"},navy="#113854",teal="#00665F",gold="#FFF4D6";
const range=(s,addr)=>s.getRange(addr);
const style=(s,addr,o)=>{const f=range(s,addr).format;for(const [k,v] of Object.entries(o))f[k]=v};
const put=(s,addr,v)=>{range(s,addr).values=v};
const width=(s,w)=>w.forEach((x,k)=>range(s,String.fromCharCode(65+k)+"1").format.columnWidthPx=x);
const hdr={fill:"#E7EEF4",font:{...font,bold:true,color:navy},horizontalAlignment:"center",rowHeightPx:32};
const statuses=["未测","通过","失败","阻塞","未覆盖","不适用"];
function table(s,cols,rows,w,name,h,inputs){
const end=String.fromCharCode(cols.length+64),last=rows.length+1,addr="A1:"+end+last;
put(s,addr,[cols,...rows]);
const t=s.tables.add(addr,true,name);t.style="TableStyleLight1";t.showFilterButton=true;
width(s,w);style(s,addr,{font,verticalAlignment:"center",wrapText:true,rowHeightPx:h});style(s,"A1:"+end+"1",hdr);
style(s,"A2:A"+last,{font:{...font,bold:true,color:teal},horizontalAlignment:"center"});
style(s,inputs,{fill:gold});s.freezePanes.freezeRows(1);
}
const order=["A01","A03","B01","F01","F02","C01","C02","C05","D01","D02","E01","E02"];
for(const [s,tag,name] of [[a,"Android","AndroidCases"],[i,"iOS","IosCases"],[d,"开发复核","DevCases"]]){
let rows=s===d?dev.map(([id,priority,st,item,how,pass])=>[id,priority,item,how,pass,"未测",st]):cases.filter(r=>[tag,"双端"].includes(r[1])).sort((u,v)=>{let score=r=>r[2]==="首轮"?order.indexOf(r[0]):r[2]==="完整"?20:30;return score(u)-score(v)}).map(([id,os,round,item,how,pass])=>[id,round,item,how,pass,"未测",""]);
let n=rows.length+1;
table(s,["编号",s===d?"优先级":"轮次","检查项",s===d?"开发操作":"手机操作","通过条件","结果",s===d?"进展与证据":"实测现象与问题号"],rows,[78,88,155,358,378,99,245],name,80,"F2:G"+n);
style(s,"B2:B"+n,{horizontalAlignment:"center"});style(s,"F2:F"+n,{horizontalAlignment:"center",font:{...font,bold:true}});
const r=range(s,"F2:F"+n);r.dataValidation={rule:{type:"list",values:statuses}};
for(const [x,bg,fg] of [["通过","#D8F2EA","#005848"],["失败","#FDE2DD","#942E26"],["阻塞","#FDEACE","#954005"],["未覆盖","#EBE4FB","#603692"]])r.conditionalFormats.addCustom('=F2="'+x+'"',{fill:bg,font:{color:fg,bold:true}});
}
const empty=n=>Array(n).fill("");
table(p,["平台","分钟","采样 Hz","已处理帧","姿势 ms","场景 ms","间隔 ms","丢帧","跳过","画幅与焦段","温升与快门表现","条件变化及证据"],["Android","iOS"].flatMap(os=>[0,5,10,15].map(t=>[os,t,...empty(10)])),[108,80,95,102,96,96,95,82,80,145,205,205],"PerfLog",46,"C2:L9");
table(bugs,["问题号","平台","用例号","复现步骤与条件","预期与实际","复现次数","影响和恢复方式","证据文件与时间点","复测构建及结果"],Array.from({length:15},(_,k)=>["Q"+String(k+1).padStart(2,"0"),...empty(8)]),[92,103,90,250,220,110,210,200,200],"IssueLog",68,"B2:I16");
home.showGridLines=false;
width(home,[22,143,105,100,100,100,100,100,135,168]);
style(home,"A1:J24",{font,verticalAlignment:"center",rowHeightPx:29});
const title=(n,str)=>{put(home,"A"+n+":B"+n,[["×",str]]);style(home,"A"+n,{font:{...font,color:"#B4C5CE"}});style(home,"B"+n+":J"+n,{font:{...font,bold:true,size:n===2?14:11,color:navy},rowHeightPx:35,borders:{bottom:{style:"thin",color:"#92ADBE"}}});};
title(2,"FrameLine    Phase 1 双端验收");put(home,"B3",[["验收概览"]]);
title(5,"各端进度");put(home,"B6:J6",[["工作表","项目数",...statuses,"首轮通过数"]]);style(home,"B6:J6",hdr);
for(const [index,name,n] of [[7,"Android",37],[8,"iOS",37],[9,"开发复核",12]]){
put(home,"B"+index,[[name]]);
const sub="'"+name+"'!",f=sub+"$F$2:$F$"+n,b=sub+"$B$2:$B$"+n,id=sub+"$A$2:$A$"+n;
range(home,"C"+index+":I"+index).formulas=[['=COUNTA('+id+')',...statuses.map((_,k)=>'=COUNTIF('+f+','+String.fromCharCode(68+k)+'$6)')]];
if(index<9)range(home,"J"+index).formulas=[['=COUNTIFS('+b+',"首轮",'+f+',"通过")']];
}

style(home,"C7:J9",{horizontalAlignment:"center"});style(home,"E7:E9",{font:{...font,bold:true,color:teal}});
title(11,"记录设备与安装环境");
put(home,"B12:J14",[["平台","构建号","提交","机型","系统","日期","安装方式","是否充电","补充说明"],["Android","53010775399","67aed48",...empty(6)],["iOS","53010389300","a75bc20",...empty(6)]]);style(home,"B12:J12",hdr);style(home,"E13:J14",{fill:gold,rowHeightPx:42,wrapText:true});
title(16,"填写顺序");
for(const [idx,str] of [
"每台手机先做对应工作表前 11 项。黄色区域可填写，用结果下拉框更新进度。多台同平台设备请各存一份。",
"首轮先看新帧、人物引导与水平仪，再核对相册和离线导入。出现误拍、丢片或闪退时，先保留现场。",
"未触发的条件项选未覆盖，缺少条件选阻塞，确实不适用请备注依据。失败项在问题记录中填写同一个问题号。",
"性能记录按第 0、5、10、15 分钟填写，缺少读数留空。有效姿态频率、P95 和定量温升由开发侧另测。",
"开发复核含 10 项 P0 和 1 项可选 P1。进度仅统计结果，阶段是否通过需结合证据和遗留问题判断。",
"基线及操作说明见仓库 docs/ROADMAP.md#baseline。请按构建号安装，iOS 需自签。"
].entries())put(home,"B"+(idx+17),[[str]]);
await fs.mkdir(out,{recursive:true});wb.recalculate();
await(await SpreadsheetFile.exportXlsx(wb)).save(file);
const saved=await SpreadsheetFile.importXlsx(await FileBlob.load(file));saved.recalculate();
const stats=()=>saved.worksheets.getItem("验收概览").getRange("B6:J9").values;console.log(JSON.stringify(stats()));
for(const [k,s,addr] of [[0,home,"A1:J22"],[1,a,"A1:G5"],[2,i,"A1:G5"],[3,d,"A1:G4"],[4,p,"A1:L4"],[5,bugs,"A1:I3"]]){
await fs.writeFile(base+k+".png",new Uint8Array(await (await wb.render({sheetName:s.name,range:addr,scale:1,format:"png"})).arrayBuffer()));
}
saved.worksheets.getItem("Android").getRange("F2").values=[["通过"]];saved.recalculate();
console.log("trial",JSON.stringify(stats()[1]));
