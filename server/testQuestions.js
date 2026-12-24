/* ============================================================
   Double J's Arcade: Wedge Wars — Test Question Bank
   Zero API calls. Use for testing round types.
   ============================================================ */

const TEST_QUESTIONS = {
  standard: [
    { question: 'What planet is known as the Red Planet?', options: ['Venus', 'Mars', 'Jupiter', 'Saturn'], correctIndex: 1, category: 'Science & Nature' },
    { question: 'What year did the Titanic sink?', options: ['1905', '1912', '1920', '1898'], correctIndex: 1, category: 'History' },
    { question: 'What is the capital of Australia?', options: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], correctIndex: 2, category: 'Geography' },
    { question: 'Who painted the Mona Lisa?', options: ['Michelangelo', 'Da Vinci', 'Raphael', 'Donatello'], correctIndex: 1, category: 'Art & Literature' },
    { question: 'What element has the chemical symbol "O"?', options: ['Gold', 'Osmium', 'Oxygen', 'Oganesson'], correctIndex: 2, category: 'Science & Nature' },
  ],
  freeText: [
    { question: 'What is the largest ocean on Earth?', answer: 'Pacific Ocean', acceptableAnswers: ['Pacific', 'the Pacific', 'Pacific ocean'], hint: 'It borders Asia and the Americas', category: 'Geography' },
    { question: 'Who wrote "Romeo and Juliet"?', answer: 'William Shakespeare', acceptableAnswers: ['Shakespeare', 'Wm Shakespeare'], hint: 'An English playwright from Stratford-upon-Avon', category: 'Art & Literature' },
    { question: 'What is the fastest land animal?', answer: 'Cheetah', acceptableAnswers: ['cheetah', 'the cheetah', 'a cheetah'], hint: 'It\'s a big cat with spots', category: 'Science & Nature' },
  ],
  blitz: [
    { question: 'How many sides does a triangle have?', options: ['2', '3', '4', '5'], correctIndex: 1 },
    { question: 'What color is the sky?', options: ['Red', 'Green', 'Blue', 'Yellow'], correctIndex: 2 },
    { question: 'What is 2 + 2?', options: ['3', '4', '5', '6'], correctIndex: 1 },
    { question: 'How many days in a week?', options: ['5', '6', '7', '8'], correctIndex: 2 },
    { question: 'What is the opposite of hot?', options: ['Warm', 'Cold', 'Mild', 'Cool'], correctIndex: 1 },
    { question: 'Which month comes after January?', options: ['March', 'February', 'April', 'December'], correctIndex: 1 },
    { question: 'How many legs does a spider have?', options: ['6', '8', '10', '4'], correctIndex: 1 },
    { question: 'What shape is a stop sign?', options: ['Circle', 'Square', 'Octagon', 'Triangle'], correctIndex: 2 },
    { question: 'What is the boiling point of water in Fahrenheit?', options: ['100', '200', '212', '180'], correctIndex: 2 },
    { question: 'How many continents are there?', options: ['5', '6', '7', '8'], correctIndex: 2 },
  ],
  closeCall: [
    { question: 'Which of these countries has the largest population?', rankedAnswers: ['India', 'China', 'United States', 'Indonesia', 'Pakistan'], category: 'Geography' },
    { question: 'Which of these mountains is the tallest?', rankedAnswers: ['Everest', 'K2', 'Kangchenjunga', 'Lhotse', 'Makalu'], category: 'Geography' },
    { question: 'Which movie earned the most at the box office?', rankedAnswers: ['Avatar', 'Avengers: Endgame', 'Titanic', 'Star Wars: TFA', 'Jurassic World'], category: 'Entertainment' },
  ],
  grabBag: [
    {
      question: 'Which of these are fruits?',
      allOptions: ['Apple', 'Carrot', 'Banana', 'Potato', 'Orange', 'Broccoli', 'Grape', 'Onion', 'Mango', 'Celery', 'Peach', 'Garlic', 'Strawberry', 'Lettuce', 'Watermelon', 'Corn'],
      correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
      category: 'Science & Nature',
    },
    {
      question: 'Which of these are real U.S. states?',
      allOptions: ['Texas', 'Lincoln', 'Florida', 'Franklin', 'Ohio', 'Jefferson', 'Oregon', 'Columbia', 'Alaska', 'Hamilton', 'Nevada', 'Roosevelt', 'Maine', 'Edison', 'Iowa', 'Newton'],
      correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
      category: 'Geography',
    },
    {
      question: 'Which of these are Marvel superheroes?',
      allOptions: ['Spider-Man', 'Batman', 'Iron Man', 'Superman', 'Thor', 'Flash', 'Hulk', 'Aquaman', 'Black Widow', 'Green Lantern', 'Captain America', 'Wonder Woman', 'Hawkeye', 'Catwoman', 'Scarlet Witch', 'Robin'],
      correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
      category: 'Entertainment',
    },
  ],
  switchagories: [
    { question: 'What is the longest river in the world?', options: ['Amazon', 'Nile', 'Mississippi', 'Yangtze'], correctIndex: 1, category: 'Geography' },
    { question: 'Who directed "Jaws"?', options: ['George Lucas', 'Steven Spielberg', 'Martin Scorsese', 'Francis Ford Coppola'], correctIndex: 1, category: 'Entertainment' },
    { question: 'In what year did World War II end?', options: ['1943', '1944', '1945', '1946'], correctIndex: 2, category: 'History' },
    { question: 'Who wrote "1984"?', options: ['Aldous Huxley', 'George Orwell', 'Ray Bradbury', 'H.G. Wells'], correctIndex: 1, category: 'Art & Literature' },
    { question: 'What gas do plants absorb?', options: ['Oxygen', 'Nitrogen', 'Carbon Dioxide', 'Hydrogen'], correctIndex: 2, category: 'Science & Nature' },
    { question: 'How many players on a basketball team on the court?', options: ['4', '5', '6', '7'], correctIndex: 1, category: 'Sports & Leisure' },
  ],
  steal: [
    { question: 'What is the smallest planet in our solar system?', options: ['Mars', 'Mercury', 'Venus', 'Pluto'], correctIndex: 1, category: 'Science & Nature' },
    { question: 'Which country gave the Statue of Liberty to the US?', options: ['England', 'Spain', 'France', 'Italy'], correctIndex: 2, category: 'History' },
    { question: 'What is the hardest natural substance?', options: ['Gold', 'Iron', 'Diamond', 'Titanium'], correctIndex: 2, category: 'Science & Nature' },
    { question: 'In what city are the 2024 Olympics held?', options: ['Tokyo', 'Paris', 'Los Angeles', 'London'], correctIndex: 1, category: 'Sports & Leisure' },
    { question: 'What is the most spoken language in the world?', options: ['English', 'Spanish', 'Mandarin', 'Hindi'], correctIndex: 2, category: 'Geography' },
  ],
};

/**
 * Get test questions for a given round type.
 * Returns a copy so the original isn't mutated.
 */
function getTestQuestions(roundType, count) {
  const questions = TEST_QUESTIONS[roundType] || TEST_QUESTIONS.standard;
  // Return up to `count` questions, cycling if needed
  const result = [];
  for (let i = 0; i < (count || questions.length); i++) {
    result.push({ ...questions[i % questions.length] });
  }
  return result;
}

module.exports = { TEST_QUESTIONS, getTestQuestions };
