'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/auth-server');
const {message,sender}=require('../student-welcome');
const student={username:'teststudent',email:'student@example.test',firstName:'Silvana',password:'Fake<&>pass123',expiresOn:'2099-12-31'};
test('Admin creation sends the class welcome only after success',async t=>{
 const f=await fixture(t);
 const create=()=>f.request('/api/admin/create-account',student,null,true);
 const invalid=await f.request('/api/admin/create-account',{...student,email:'name,student@example.test'},null,true);
 assert.equal(invalid.status,400);
 const r=await create();
 assert.equal(r.status,201);
 assert.equal(r.body.welcomeSent,true);
 assert.ok(!JSON.stringify(r.body).includes(student.password));
 const mail=await f.mail();
 assert.equal(mail.to.address,student.email);
 for(const value of ['Hi Silvana,','Username: teststudent','Password: '+student.password,'https://swt.up.railway.app/','31 December 2099','86821798435','87982192125','iptbrisbane.com.au/registration','chat.whatsapp.com/','+61 481 332 072'])assert.ok(mail.text.includes(value),value);
 assert.match(mail.html,/Fake&lt;&amp;&gt;pass123/);
 assert.equal((await create()).status,409);
 assert.deepEqual(await f.mail(),mail);
});
test('Self-service welcome excludes class resources and handles mail failure',async()=>{
 const mail=message(student);
 assert.match(mail.text,/Welcome to IPT Brisbane/);
 assert.ok(mail.text.includes(student.password));
 assert.doesNotMatch(mail.text+mail.html,/zoom.us|chat.whatsapp.com|registration|in class today/);
 assert.equal(await sender({sendMail:async()=>{throw Error('offline')}},'test@example.test')(student),false);
});
