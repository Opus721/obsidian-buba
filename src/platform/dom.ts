//                                                                                                               
//                                                                                                              
//                                                                                                                 
//                                                                                           

/** Whether `x` is a `type` of whichever window it belongs to. */
export function isA<T>(x: unknown, type: { new (): T }): x is T {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof (x as Partial<Node>).instanceOf === 'function' &&
    (x as Node).instanceOf(type)
  );
}
