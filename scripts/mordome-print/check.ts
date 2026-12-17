import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { db } from "../../lib/db";
import { printTokenHash } from "../../lib/kitchen-print";
import { POST as pair } from "../../app/api/integrations/mordome-print/route";
import { GET, POST } from "../../app/api/integrations/kitchen-print/route";

async function check() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname,"127.0.0.1");
  assert.equal(url.username,"print_test");
  const token = randomBytes(32).toString("hex");
  const unit = await db.establishment.create({ data: { name:"Loja teste", slug:"teste", organization:{ create:{name:"Teste",slug:"teste"} } } });
  const establishmentId = unit.id;
  const request = (body?: object, secret = token) => new Request("http://localhost/", {
    headers: { authorization: "Bearer " + secret }, method: body ? "POST":"GET", body: body && JSON.stringify(body),
  });
  await db.printPairing.create({data:{establishmentId,codeHash:printTokenHash("123456"),expiresAt:new Date(Date.now()+60000)}});
  const pending = { code:"123456", computer:"PC", printers:["POS"] };
  assert.equal((await pair(request(pending))).status,204);
  assert.equal((await pair(request(pending))).status,409);
  assert.equal((await GET(request())).status,401);
  const proposal = await db.printPairing.findUniqueOrThrow({where:{establishmentId}});
  const agent = await db.kitchenPrintAgent.create({data:{establishmentId,name:"PC",tokenHash:proposal.tokenHash!,
    printConfig:{primary:"POS",orders:true,conferences:true,receipts:true,routes:{}},printers:proposal.printers}});
  const j = await db.kitchenPrintJob.create({data:{agentId:agent.id,purpose:"TEST",payload:"dGVzdA=="}});
  const list = await (await GET(request())).json();
  assert.deepEqual(list.jobs,[{id:j.id,printers:["POS"]}]);
  const claim = (printers:string[]) => POST(request({action:"CLAIM",jobId:j.id,printers}));
  assert.equal((await claim([])).status,409);
  const calls=await Promise.all([claim(["POS"]),claim(["POS"])]);
  assert.deepEqual(calls.map(r=>r.status).sort(),[200,409]);
  const reserved = await calls.find(r=>r.ok)!.json();
  assert.equal(reserved.parts[0].printer,"POS");
  await POST(request({action:"ACK",jobId:j.id}));
  assert.equal((await db.kitchenPrintJob.findUniqueOrThrow({where:{id:j.id}})).status,"SENDING");
  assert.equal((await (await GET(request())).json()).uncertain,1);
  for(let i=0;i<2;i++) assert.equal((await POST(request({action:"ACK",jobId:j.id,claimId:reserved.claimId}))).status,200);
  assert.equal((await db.kitchenPrintJob.findUniqueOrThrow({where:{id:j.id}})).status,"SENT");
  console.log("OK: vínculo descartável, autorização, impressora ausente, concorrência e confirmação idempotente.");
}
check().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.$disconnect());
