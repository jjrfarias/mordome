import test from "node:test";
import assert from "node:assert/strict";
import { destinations, groupTickets, parseConfig, printConfig } from "../lib/mordome-print.ts";

const setup = { primary:"POS", orders:true, receipts:true, conferences:true, routes:{floor:"Cozinha", "station:bar":"Bar", conference:"Frente",receipt:"Caixa", delivery:"Expedição"} };
const ticket = { establishment:"Unidade", label:"Mesa 5", orderId:"ABC", sentAt:new Date(), items:[
  {name:"Água", quantity:1, station:"bar"}, {name:"Pastel", quantity:2}, {name:"Suco", quantity:1, station:"bar"},
] };
const job = { payload:"a", parts:null, purpose:null, saleId:null, conferenceTabId:null, conferenceDeliveryOrderId:null };
test("uma única impressora recebe o pedido inteiro de qualquer canal",()=>{
  for(const channel of ["counter","floor","delivery"] as const) {
    const parts = groupTickets({...setup,routes:{}},channel,ticket);
    assert.deepEqual(parts.map(p=>p.printer),["POS"]);
    assert.match(Buffer.from(parts[0].payload,"base64").toString(),/Agua[\s\S]*Pastel[\s\S]*Suco/);
  }
});
test("a estação tem prioridade e itens com a mesma fila saem juntos",()=>{
  const parts = groupTickets(setup,"floor",ticket);
  assert.deepEqual(parts.map(p=>p.printer),["Bar","Cozinha"]);
  assert.doesNotMatch(Buffer.from(parts[0].payload,"base64").toString(),/Pastel/);
  assert.doesNotMatch(Buffer.from(parts[1].payload,"base64").toString(),/Agua|Suco/);
  assert.deepEqual(groupTickets(setup,"delivery",ticket).map(p=>p.printer),["Bar","Expedição"]);
  assert.equal(groupTickets({...setup,routes:{floor:"Bar","station:bar":"Bar"}},"floor",ticket).length,1);
});
test("comprovantes, conferências e trabalhos anteriores usam os destinos corretos",()=>{
  assert.equal(destinations(setup,job)[0].printer,"POS");
  assert.equal(destinations(setup,{...job,saleId:"s"})[0].printer,"Caixa");
  for(const source of [{conferenceTabId:"t"},{conferenceDeliveryOrderId:"d"}]) assert.equal(destinations(setup,{...job,...source})[0].printer,"Frente");
  const parts = groupTickets(setup,"floor",ticket);
  assert.deepEqual(destinations(setup,{...job,parts}),parts);
});
test("aceita filas de rede e rejeita controles e destinos desconhecidos",()=>{
  assert.equal(parseConfig(null),undefined);
  assert.ok(printConfig.safeParse({...setup,primary:String.raw`\\servidor\Fila 01`}).success);
  assert.equal(parseConfig({...setup,primary:"nome\ninválido"}),undefined);
  assert.equal(parseConfig({...setup,routes:{unknown:"POS"}}),undefined);
});
