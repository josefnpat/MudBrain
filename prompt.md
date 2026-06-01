Make JavaScript script called "MudBrain" that will connect an AI to a telnet mud, and allow the so to try and play the mud. 

Here's the config.json file I want (saved as config.default.json and expected to be copied by the user and ignored by .gitignore):

```json
{
  "prompt": "You are connected to a MUD. Be a good player.",
  "GeminiKey": "...",
  "DefaultRequestTime": 5,
  "MinRequestTime": 1.0,
  "MaxRequestTime": 10.0,
  "MudServer": "localhost",
  "MudPort": 49458
}
```

The ai will be expected to provide a response in json that fits this:

```json
{
  "Message":"help",
  "WaitTime": 5.0,
  "Reasoning": "I am new, and I need help. I will use the help command!"
}
```

This will:

* Allow custom prompts

* Use Gemini API

* if provided await time it will attempt to wait that long for the AI to respond. If an ai wants to wait around, they can.
  * The idea here is that if gemini responds in less than one second and it wants to send it to the mud right away, the command will be limited to MinRequestTime. If gemini responds beyond the MaxRequestTime, it will send the response to the mud as soon as it can.
  
* the client will cache all input from the telnet, and the cear it when it sends it to the AI. Then on return, it will send the request to the mud and attempt to wait the designated time.
  * You will start a conversation session with the ai, and append to it. You are not constantly starting a new conversation.
  
  * Handle or filter Telnet negotiation sequences
  
  * Handling asynchronous events: Inform the gemini of all things that happened since their last action. For example, in this case:
    * the agent informs the script to `move east`
    
    * Bob walks into the room and says "heyo what's up"
    
    * the script has waiting the appropriate amont of time, the script will send the agent:
    
      ```
      move east
      You move east.
      Bob enters the room from the north.
      Bob says "heyo what's up"
      ```
  
* it will nicely print out the return from the AI.and the Telnet so that the programmer can observe.

* The prompt supplied by config is the second half of of the prompt. You will internally decide on the first half of that prompt, so that the script can properly interpret the response.

  * This will be reviewed by the developer to try and harden this.

* Gracefully handle agent errors/timeouts.

* The client should attempt to handle common LLM response issues, such as markdown stripping etc.

I expect to run this from a command line:

`node MudBrain.js`