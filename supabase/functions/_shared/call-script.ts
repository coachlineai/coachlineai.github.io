// Scripts are phrased for speech. Account and payment state must come from the server.
export const callTime = {includedSeconds:180, offerAtSeconds:150, extraSeconds:180, priceCents:199};
export const callWords = {
  hello:(name:string)=>`Hey, whassup! You’re talking to ${name}’s AI coach. What should I call you?`,
  email:'What email did you use to sign up?',
  looking:'Give me a sec, I’m checking if you’re part of the team.',
  unknown:'I couldn’t match this phone to the team. If you already joined, call back from the number you signed up with. Otherwise, head to my Coachline page and tap Join. Peace out!',
  onboarding:'I found you! We’ve just gotta finish your setup. Want me to text the link to the number you signed up with?',
  sent:'Just sent it. Finish that and we can get into your plan. Talk soon!',
  unsent:'That text didn’t go through. Open my Coachline page and tap Message to pick up your setup. Peace out!',
  unpaid:'Your setup is there. Pick a coaching plan on my page, then call me back. I’ll see you on the team!',
  member:'You’re in! What do you want to work on today? We can talk through your meals or your next workout.',
  offer:'Quick heads-up, we’ve got about thirty seconds left. Another three minutes is a dollar ninety-nine. Want me to text you the link?',
  extended:'You’re all set. We’ve got three more minutes. Where were we?',
  goodbye:'Gotta run. Hit me in the chat and we’ll pick this up. Peace out!',
  unavailable:'I’m having trouble checking your account right now. Hit me in the chat and we’ll pick it up there.'
};

export function clockAction(deadlineMs:number,nowMs:number) {
  const remaining=Math.max(0,Math.ceil((deadlineMs-nowMs)/1000));
  return {remaining,action:remaining===0?'hang_up':remaining<=5?'goodbye':remaining<=30?'offer':'coach'};
}
