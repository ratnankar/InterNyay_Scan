import onnx, numpy as np
from onnx import helper, numpy_helper, TensorProto
m = onnx.load('model.onnx')
g = m.graph
new_nodes = []
count = 0
for n in g.node:
    if n.op_type != 'Einsum':
        new_nodes.append(n); continue
    w, x = n.input
    base = n.name.replace('/', '_') + '_ws'
    shape_c = numpy_helper.from_array(np.array([-1, 1, 1, 1, 1], dtype=np.int64), base + '_shape')
    axes_c = numpy_helper.from_array(np.array([0], dtype=np.int64), base + '_axes')
    g.initializer.extend([shape_c, axes_c])
    new_nodes += [
        helper.make_node('Reshape', [w, base + '_shape'], [base + '_w']),
        helper.make_node('Mul', [base + '_w', x], [base + '_prod']),
        helper.make_node('ReduceSum', [base + '_prod', base + '_axes'], [n.output[0]], keepdims=0),
    ]
    count += 1
del g.node[:]
g.node.extend(new_nodes)
onnx.checker.check_model(m)
onnx.save(m, 'model_noeinsum.onnx')
print('rewrote', count)
