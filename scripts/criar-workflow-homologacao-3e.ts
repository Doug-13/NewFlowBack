import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { PrismaService } from '../src/prisma/prisma.service'
import type { Prisma } from '../src/generated/prisma/client'

// Exemplo de grafo BPMN destinado à configuração/homologação. Nunca executa jobs.
// Transfira este arquivo para scripts/ no NewFlowBack antes de executar.
const CODE = 'HOM3E' 
const NAME = 'Homologação BPMN 3E — Fluxo completo'
const VERSION = '1.0'
const id = (prefix: string) => `${prefix}_3E`

type Node = { key: string; type: string; kind: string; name: string; config?: Record<string, unknown> }
const nodes: Node[] = [
  { key: 'Inicio', type: 'bpmn:startEvent', kind: 'startEvent', name: 'Solicitação recebida' },
  { key: 'Analise', type: 'bpmn:userTask', kind: 'userTask', name: 'Análise e aprovação', config: { deadline: { enabled: true, minutes: 1440 }, description: 'Aprovar, reprovar ou solicitar correção.' } },
  { key: 'Correcao', type: 'bpmn:userTask', kind: 'userTask', name: 'Corrigir documento' },
  { key: 'Timer', type: 'bpmn:intermediateCatchEvent', kind: 'intermediateCatchEvent', name: 'Aguardar 60 segundos', config: { timer: { enabled: true, delaySeconds: 60 } } },
  { key: 'Sinal', type: 'bpmn:receiveTask', kind: 'receiveTask', name: 'Aguardar sinal de liberação', config: { eventTrigger: { enabled: true, type: 'signal', name: 'homologacao3e.liberar' } } },
  { key: 'Integracao', type: 'bpmn:serviceTask', kind: 'serviceTask', name: 'Integração HTTP (desabilitada)', config: { automation: { enabled: false, type: 'http', http: { method: 'POST', url: 'https://api.exemplo.com/webhook', body: { origem: 'newflow', teste: true } } } } },
  { key: 'Fim', type: 'bpmn:endEvent', kind: 'endEvent', name: 'Concluído' },
  { key: 'Rejeitado', type: 'bpmn:endEvent', kind: 'endEvent', name: 'Rejeitado' },
]
const edges = [
  ['Inicio', 'Analise', ''],
  ['Analise', 'Timer', 'approved'],
  ['Analise', 'Correcao', 'changes_requested'],
  ['Correcao', 'Analise', ''],
  ['Analise', 'Rejeitado', 'rejected'],
  ['Timer', 'Sinal', ''],
  ['Sinal', 'Integracao', ''],
  ['Integracao', 'Fim', ''],
] as const
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/>/g,'&gt;')
function buildXml() {
  const flowBySource = (source: string) => edges.map((e,i)=>({e,i})).filter(({e})=>e[0]===source).map(({i})=>`      <bpmn:outgoing>${id('Fluxo_'+(i+1))}</bpmn:outgoing>`).join('\n')
  const flowByTarget = (target: string) => edges.map((e,i)=>({e,i})).filter(({e})=>e[1]===target).map(({i})=>`      <bpmn:incoming>${id('Fluxo_'+(i+1))}</bpmn:incoming>`).join('\n')
  const type = (k:string)=> k==='startEvent'||k==='endEvent'||k==='userTask'||k==='receiveTask'||k==='serviceTask'||k==='intermediateCatchEvent' ? k : 'task'
  const elementXml=nodes.map(n=> {
    const tag=type(n.kind)
    return `    <bpmn:${tag} id="${id(n.key)}" name="${escapeXml(n.name)}">\n${flowByTarget(n.key)}\n${flowBySource(n.key)}\n${n.key==='Timer'?'      <bpmn:timerEventDefinition id="TimerDef_3E"><bpmn:timeDuration xsi:type="bpmn:tFormalExpression">PT60S</bpmn:timeDuration></bpmn:timerEventDefinition>\n':''}    </bpmn:${tag}>`
  }).join('\n')
  const seqXml=edges.map((e,i)=>`    <bpmn:sequenceFlow id="${id('Fluxo_'+(i+1))}" sourceRef="${id(e[0])}" targetRef="${id(e[1])}" ${e[2]?`name="${escapeXml(e[2])}"`:''}/>`).join('\n')
  const positions:Record<string,[number,number,number,number]>={Inicio:[100,160,36,36],Analise:[215,128,125,90],Correcao:[220,345,125,80],Timer:[445,155,36,36],Sinal:[570,128,125,90],Integracao:[785,128,140,90],Fim:[1030,154,36,36],Rejeitado:[460,345,36,36]}
  const shapes=nodes.map(n=>{const [x,y,w,h]=positions[n.key];return `    <bpmndi:BPMNShape id="Shape_${id(n.key)}" bpmnElement="${id(n.key)}"><dc:Bounds x="${x}" y="${y}" width="${w}" height="${h}"/></bpmndi:BPMNShape>`}).join('\n')
  const centers=(k:string):[number,number]=>{const [x,y,w,h]=positions[k];return [x+w/2,y+h/2]}
  const waypoints=edges.map((e,i)=>{const [sx,sy]=centers(e[0]),[tx,ty]=centers(e[1]);return `    <bpmndi:BPMNEdge id="Edge_${i+1}_3E" bpmnElement="${id('Fluxo_'+(i+1))}"><di:waypoint x="${sx}" y="${sy}"/><di:waypoint x="${tx}" y="${ty}"/></bpmndi:BPMNEdge>`}).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_3E" targetNamespace="http://newflow.local/homologacao">\n  <bpmn:process id="Process_3E" isExecutable="false">\n${elementXml}\n${seqXml}\n  </bpmn:process>\n  <bpmndi:BPMNDiagram id="Diagram_3E"><bpmndi:BPMNPlane id="Plane_3E" bpmnElement="Process_3E">\n${shapes}\n${waypoints}\n  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>\n</bpmn:definitions>`
}
async function main() {
  if (process.env.NEWFLOW_AUTOMATION_WORKER_ENABLED === 'true' || process.env.NEWFLOW_HTTP_ENABLED === 'true') {
    throw new Error('Desative NEWFLOW_AUTOMATION_WORKER_ENABLED e NEWFLOW_HTTP_ENABLED antes de criar o fluxo.')
  }
  const prisma = new PrismaService()
  try {
    await prisma.$connect()
    const admins = await prisma.users.findMany({ where: {role: 'admin', is_active: true }, select: {account_id:true} })
    const accounts = [...new Set(admins.map(a=>a.account_id))]
    const requested = process.env.NEWFLOW_SEED_ACCOUNT_ID
    if (!accounts.length) throw new Error('Nenhuma conta com usuario admin ativo foi encontrada. Nenhuma alteracao realizada.')
    if (requested && !accounts.includes(requested)) throw new Error('NEWFLOW_SEED_ACCOUNT_ID nao pertence a um administrador ativo.')
    if (!requested && accounts.length !== 1) throw new Error('Ha mais de uma conta com admin; configure NEWFLOW_SEED_ACCOUNT_ID antes de executar. Nenhuma alteracao realizada.')
    const accountId=requested ?? accounts[0]
    const existing = await prisma.processes.findFirst({where:{account_id:accountId,code:CODE},select:{id:true,workflow_id:true}})
    if(existing) {
      const current=await prisma.workflows.findFirst({where:{account_id:accountId,process_id:existing.id},select:{id:true,name:true}})
      console.log('Processo de homologacao ja existe. Nenhum dado duplicado ou substituido.')
      console.log({processId:existing.id,workflowId:current?.id??existing.workflow_id})
      return
    }
    const result=await prisma.$transaction(async tx=> {
      const process=await tx.processes.create({data:{account_id:accountId,name:NAME,code:CODE,description:'Fluxo de homologacao 3E. Nao executar em producao.',status:'active',is_active:true}})
      const configs=nodes.map((n,i)=>({id:randomUUID(),workflowId:'',elementId:id(n.key),elementType:n.type,elementName:n.name,kind:n.key==='Inicio'?'start':n.kind==='endEvent'?'end':n.kind==='userTask'?'activity':n.kind==='serviceTask'?'system-task':n.kind==='receiveTask'?'message':'timer',config:n.config??{},accountId,scopeLevel:'process',processId:process.id,processName:NAME,tenantId:accountId,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}))
      const workflowId=randomUUID()
      for (const c of configs)c.workflowId=workflowId
      const graph=nodes.map((n,i)=>({workflow_id:workflowId,account_id:accountId,process_id:process.id,process_name:NAME,element_id:id(n.key),element_type:n.type,element_kind:n.kind,name:n.name,order_index:i,is_start:n.kind==='startEvent',is_end:n.kind==='endEvent',is_executable:n.kind!=='startEvent' && n.kind!=='endEvent',config:JSON.parse(JSON.stringify(n.config??{})) as Prisma.InputJsonValue}))
      const w=await tx.workflows.create({data:{id:workflowId,public_id:randomUUID(),account_id:accountId,process_id:process.id,process_name:NAME,name:NAME,description:'Homologacao BPMN 3E: aprovacoes, prazos, signal, HTTP desligado e historico via motor. Fluxo em rascunho.',version:VERSION,status:'draft',bpmn_xml:buildXml(),steps_count:nodes.length,element_configs:configs as any,snapshots:[],scope_level:'process',tenant_id:accountId}})
      await tx.workflow_elements.createMany({data:graph})
      await tx.workflow_transitions.createMany({data:edges.map((e,i)=>({workflow_id:workflowId,account_id:accountId,process_id:process.id,process_name:NAME,sequence_flow_id:id('Fluxo_'+(i+1)),source_element_id:id(e[0]),target_element_id:id(e[1]),name:e[2]||null,outcome:e[2]||null,condition_type:'always',is_default:!e[2],order_index:i,config:{}}))})
      await tx.workflow_activity_configs.createMany({data:[{workflow_id:workflowId,element_id:id('Analise'),element_name:'Análise e aprovação',activity_type:'userTask',assignment_mode:'user',allow_approve:true,allow_reject:true,allow_request_changes:true,allow_comment:true},{workflow_id:workflowId,element_id:id('Correcao'),element_name:'Corrigir documento',activity_type:'userTask',assignment_mode:'user',allow_approve:true,allow_comment:true}]})
      await tx.workflow_activity_actions.createMany({data:[{workflow_id:workflowId,element_id:id('Analise'),action_key:'approve',action_name:'Aprovar',action_label:'Aprovar',outcome:'approved',next_element_id:id('Timer'),is_active:true},{workflow_id:workflowId,element_id:id('Analise'),action_key:'reject',action_name:'Reprovar',action_label:'Reprovar',outcome:'rejected',next_element_id:id('Rejeitado'),requires_comment:true,is_active:true},{workflow_id:workflowId,element_id:id('Analise'),action_key:'request_changes',action_name:'Solicitar correção',action_label:'Devolver',outcome:'changes_requested',next_element_id:id('Correcao'),requires_comment:true,is_active:true},{workflow_id:workflowId,element_id:id('Correcao'),action_key:'return',action_name:'Enviar para análise',action_label:'Reenviar',next_element_id:id('Analise'),is_active:true}]})
      await tx.processes.update({where:{id:process.id},data:{workflow_id:w.id}})
      return {processId:process.id,workflowId:w.id}
    },{timeout:20000,maxWait:10000})
    const check=await Promise.all([prisma.workflow_elements.count({where:{workflow_id:result.workflowId}}),prisma.workflow_transitions.count({where:{workflow_id:result.workflowId}})])
    console.log('WORKFLOW 3E CRIADO COM SUCESSO (DRAFT/INATIVO)')
    console.log('Processo ID:',result.processId)
    console.log('Workflow ID:',result.workflowId)
    console.log('Elementos:',check[0], 'Transicoes:',check[1])
    console.log('Integracao HTTP: DESABILITADA. Nenhum documento ou job criado.')
  }finally{await prisma.$disconnect()}
}
main().catch(e=>{console.error('Falha:',e instanceof Error?e.message:String(e));process.exitCode=1})
