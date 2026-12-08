//                                                                                                      
//                                                                                                              
//                                                                                               
//                                                                                                                
//                                                                                                           
//                                        

const FORMULA_START = /^[=+\-@\t\r]/;
const NUMBER = /^[-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?$/i;

export function safeCell(text: string): string {
  return FORMULA_START.test(text) && !NUMBER.test(text) ? `'${text}` : text;
}
