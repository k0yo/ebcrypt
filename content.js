chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === "courseXML") {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(request.xmlText, "text/xml");
        const seed = parseInt(xmlDoc.querySelector("course").getAttribute("seed"));
        chrome.storage.local.set({ questionOrder: [] });

        // Get all group elements (e.g., easy, challenging)
        const groups = Array.from(xmlDoc.querySelectorAll("group[name]"));
        const answers = [];

        groups.forEach(group => {
            const groupName = group.getAttribute("name");
            // Find all questions within this group
            const questions = group.querySelectorAll("question");
            let groupQuestionNumber = 0;
            questions.forEach((qNode) => {
                const qType = qNode.getAttribute("type") || "unknown";
                // For smc/mmc: <question correct="...">, decrypt and use as index for <answer>
                if (qNode.hasAttribute("correct") && (qType === "smc" || qType === "mmc")) {
                    const enc = qNode.getAttribute("correct");
                    const text = qNode.getAttribute("text");
                    const dec = decrypt(enc, seed);
                    const answersList = Array.from(qNode.querySelectorAll("answer"));
                    let idx = parseInt(dec, 10);
                    let correctAnswer = null;
                    if (!isNaN(idx) && idx >= 1 && idx <= answersList.length) {
                        correctAnswer = answersList[idx - 1]; // 1-based index
                    }
                    const answerText = correctAnswer ? String.fromCharCode(idx + 64) + ", " + correctAnswer.getAttribute("text") : idx;
                    answers.push({
                        group: groupName,
                        type: qType,
                        decrypted: answerText,
                        question: text,
                        index: groupQuestionNumber
                    });
                    console.log(answers);
                    groupQuestionNumber++;
                }
                // Handle <text correct="..."> elements (fillin)
                const currentQuestion = [qNode.getAttribute("text")];
                console.log(qNode.querySelectorAll("set text").length);
                console.log(qNode.querySelectorAll("set").length);
                if (qNode.querySelectorAll("set text").length > qNode.querySelectorAll("set").length) { // For normal fill-in-the-blank questions

                    const texts = qNode.querySelectorAll("text[correct]");
                    const textNodes = qNode.querySelectorAll("text[text]");
                    let text = "";
                    for (let i = 0; i < textNodes.length; i++) {
                        text += textNodes[i].getAttribute("text");
                    }
                    text = currentQuestion + text;
                    texts.forEach((node) => {
                        const enc = node.getAttribute("correct");
                        const dec = decrypt(enc, seed);
                        answers.push({
                            group: groupName,
                            type: qType,
                            decrypted: dec,
                            question: text,
                            index: groupQuestionNumber
                        });
                        groupQuestionNumber++;
                    });
                } else { // For matching fill-in-the-blank questions
                    const text = qNode.getAttribute("text");
                    const texts = qNode.querySelectorAll("text[correct]");
                    texts.forEach((node) => {
                        const enc = node.getAttribute("correct");
                        const dec = decrypt(enc, seed);
                        answers.push({
                            group: groupName,
                            type: qType,
                            decrypted: dec,
                            question: text,
                            index: groupQuestionNumber
                        });
                        groupQuestionNumber++;
                    });
                }
                // Handle <answer correct="..."> elements (mmc, etc), may have been discontinued in EB
                const options = qNode.querySelectorAll("answer[correct]");
                options.forEach((node) => {
                    const enc = node.getAttribute("correct");
                    const dec = decrypt(enc, seed);
                    answers.push({
                        group: groupName,
                        type: qType,
                        decrypted: dec,
                        index: groupQuestionNumber
                    });
                    groupQuestionNumber++;
                });
                console.log(answers);
            });

        });

        // Save answers to chrome.storage.local for popup
        chrome.storage && chrome.storage.local && chrome.storage.local.set({ ebcryptAnswers: answers });
        // No overlay injected into the website
    }
});

// Debounce helper: delays execution until `delay` ms after the last call
function debounce(fn, delay) {
    let timer = null;
    return function(...args) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            fn.apply(this, args);
            timer = null;
        }, delay);
    };
}

function onChange() {
    console.log('DOM changed');

    const entryElements = document.querySelectorAll('.c_entry-text.ng-star-inserted');
    if (entryElements.length === 0) return;

    console.log(entryElements.length);

    let current = "";
    for (let i = 0; i < entryElements.length; i++) {
        current += entryElements[i].innerHTML.replace(/&nbsp;/g, " ");
    }

    console.log("Current element:", current);


    chrome.storage.local.get(["ebcryptAnswers"]).then(result => {
        const answers = result.ebcryptAnswers || [];
        let displayList = [];

        answers.forEach(item => {
            const questionText = item.question.slice(2);
            const answerText = item.decrypted;
            if (current.includes(questionText)) {
                displayList.push(answerText);
                console.log("Question:", questionText);
                console.log("Answer:", answerText);
            }
        });

        // Always deduplicate
        listLength = displayList.length;
        console.log(displayList.slice(listLength / 2));
        console.log(displayList.slice(0, listLength / 2));
        if (displayList.slice(listLength / 2).join("; ") === displayList.slice(0, listLength / 2).join("; ")) {
            displayList = displayList.slice(0, listLength / 2);
        }

        const display = displayList.join("; ");
        console.log(display);
        if (display) {
            chrome.runtime.sendMessage({ answerText: display });
        }

    });
}

// Debounced observer: only process DOM changes after 300ms of inactivity
const debouncedOnChange = debounce(onChange, 300);

const observer = new MutationObserver(debouncedOnChange);

observer.observe(document.body, {
    childList: true,
    subtree: true
});

// Interception of 'commit.do' requests is handled by `score-modifier.js` (in the MAIN world) which overrides
// `window.fetch` and `XMLHttpRequest` at document_start. That code is intentionally separated because
// MAIN-world scripts can access the page's real fetch/XHR, while the ISOLATED world (this script) needs
// `chrome.runtime` access to display answers and cannot run in MAIN.
