'use strict';
const portal='https://swt.up.railway.app/';
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function message({username,password,firstName,classes=false,expiresOn}){
  const text=[],html=[];
  function paragraph(value,tag='p'){
    text.push(value);
    html.push('<'+tag+'>'+escape(value).replaceAll('\n','<br>')+'</'+tag+'>');
  }
  function link(title,url){
    paragraph(title,'h3');
    text.push(url);
    html.push('<a style="overflow-wrap:anywhere" href="'+escape(url)+'">'+escape(url)+'</a>');
  }
  paragraph(firstName?'Hi '+firstName+',':'Hi there,');
  paragraph(classes?'Welcome to IPT Brisbane! It was lovely having you in class today.':
    'Welcome to IPT Brisbane! Your PTE Practice Portal is ready. We’re excited to help you practise at your own pace and track your progress.');
  link('PTE Practice Portal',portal);
  const credentials='Username: '+username+'\nPassword: '+password;
  text.push(credentials);
  html.push('<pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+escape(credentials)+'</pre>');
  paragraph('Please change your password after signing in and keep your login details private. We recommend using a laptop or PC for the best practice experience.');
  paragraph('Your portal access runs through '+new Date(expiresOn+'T00:00:00Z').toLocaleDateString('en-AU',{dateStyle:'long',timeZone:'UTC'})+' (Brisbane time).');
  if(classes){
    link('Morning Class – 10 AM to 12 PM','https://us06web.zoom.us/j/86821798435?pwd=qJFOygbBLRA3CXgLFd5vORaoXM8yZf1');
    link('Evening Class – 5 PM to 7 PM','https://us06web.zoom.us/j/87982192125?pwd=NVfn0509jj2PtNIPwrdCRRcqQnONlR1');
    paragraph('Classes run Monday to Friday (Brisbane time). You can use the same links for your classes.');
    link('Registration Form','https://iptbrisbane.com.au/registration');
    paragraph('Please complete the registration form if you haven’t already.');
    link('WhatsApp Community','https://chat.whatsapp.com/Bpxu3KZDlCe6v7zy424oVW');
    paragraph('Please join our community for class updates, practice resources and important announcements.');
  }
  paragraph('If you have any questions or need help accessing the portal, feel free to contact us.');
  paragraph('Kind regards,\nPuru\nTeam IPT Brisbane\n+61 481 332 072');
  text.push('https://iptbrisbane.com.au');
  html.push('<a href="https://iptbrisbane.com.au">https://iptbrisbane.com.au</a>');
  return {subject:'Welcome to IPT Brisbane – Your PTE Practice Portal login',text:text.join('\n\n'),html:'<div style="font:16px/1.55 Arial,sans-serif;color:#17304b;max-width:630px">'+html.join('')+'</div>'};
}
function sender(transport,from){
  return async student=>{
    if(!transport)return false;
    try{
      const info=await transport.sendMail({...message(student),from:{name:'IPT Brisbane',address:from},
        replyTo:from,to:{address:student.email,name:''}});
      return !info.rejected?.length;
    }catch{return false;}
  };
}
module.exports={message,sender};
