// Monarch syntax highlighting for the c4visual language.
export default {
    keywords: [
        'transactionData','propertyScale','capabilities','maintainedBy','description','legalEntity','attributes','capability','department','masterData','middleware','properties','technology','component','consumers','container','interface','category','external','protocol','schedule','supports','carries','company','leading','process','trigger','format','manual','module','origin','partOf','system','vendor','writes','actor','asset','count','group','level','local','owner','reads','sites','bpmn','city','kind','lane','role','site','step','tags','uses','zone','key','url','via'
    ],
    softKeywords: [
        'aggregation','aliases','avoids','by','calls','caveat','column','database','datatype','dbt','describes','dialect','direction','document','expects','field','file','formula','from','grain','guideline','history','holds','in','landing','loadsFrom','maps','measure','measures','not','notTriggers','overTime','question','recipients','references','report','schema','snapshot','stage','surrogate','table','target','time','triggers','type','unit','value','valueStream','where'
    ],
    operators: [
        '<->','->','-',',','.','*','/','+'
    ],
    ignoreCase: false,
    symbols: /<->|->|-|,|\.|\(|\)|\{|\}|\*|\/|\+/,

    tokenizer: {
        initial: [
            // Soft keywords (spec §2): keywords only at a statement start, added after langium-cli
            // (scripts/soft-keyword-highlighting.mjs); `properties` keys are no statements.
            { regex: /^(\s*)(aggregation|notTriggers|valueStream|recipients|references|describes|direction|guideline|loadsFrom|surrogate|database|datatype|document|measures|overTime|question|snapshot|triggers|aliases|dialect|expects|formula|history|landing|measure|avoids|caveat|column|report|schema|target|calls|field|grain|holds|stage|table|value|where|file|from|maps|time|type|unit|dbt|not|by|in)(?![A-Za-z0-9_])(?!\s*(?:\.|<?->))/, action: [{"token":"white"},{"token":"keyword"}] },
            { regex: /([{}])(\s*)(aggregation|notTriggers|valueStream|recipients|references|describes|direction|guideline|loadsFrom|surrogate|database|datatype|document|measures|overTime|question|snapshot|triggers|aliases|dialect|expects|formula|history|landing|measure|avoids|caveat|column|report|schema|target|calls|field|grain|holds|stage|table|value|where|file|from|maps|time|type|unit|dbt|not|by|in)(?![A-Za-z0-9_])(?!\s*(?:\.|<?->))/, action: [{"token":""},{"token":"white"},{"token":"keyword"}] },
            { regex: /(properties)(\s*)(\{)/, action: [{"token":"keyword"},{"token":"white"},{"token":"","next":"@properties"}] },
            { regex: /[A-Za-z_][A-Za-z0-9_]*/, action: { cases: { '@keywords': {"token":"keyword"}, '@default': {"token":"ID"} }} },
            { regex: /[0-9]+\.[0-9]+/, action: {"token":"number"} },
            { regex: /[0-9]+/, action: {"token":"number"} },
            { regex: /"""[\s\S]*?"""/, action: {"token":"TEXT_BLOCK"} },
            { regex: /"(\\.|[^"\\\r\n])*"/, action: {"token":"string"} },
            { include: '@whitespace' },
            { regex: /@symbols/, action: { cases: { '@operators': {"token":"operator"}, '@default': {"token":""} }} },
        ],
        properties: [
            { include: '@whitespace' },
            { regex: /"(\\.|[^"\\\r\n])*"/, action: {"token":"string"} },
            { regex: /\}/, action: {"token":"","next":"@pop"} },
            { regex: /[A-Za-z_][A-Za-z0-9_]*/, action: {"token":"ID"} },
        ],
        whitespace: [
            { regex: /\s+/, action: {"token":"white"} },
            { regex: /\/\*/, action: {"token":"comment","next":"@comment"} },
            { regex: /\/\/[^\n\r]*/, action: {"token":"comment"} },
        ],
        comment: [
            { regex: /[^/\*]+/, action: {"token":"comment"} },
            { regex: /\*\//, action: {"token":"comment","next":"@pop"} },
            { regex: /[/\*]/, action: {"token":"comment"} },
        ],
    }
};
